/**
 * Persistent outbox for meeting audio segments.
 *
 * Every segment is stored (blob + metadata) BEFORE the first upload attempt,
 * removed only after the server accepted it, and retried with exponential
 * backoff otherwise. Segments left over from a crash/reload are picked up by
 * start(). The server de-duplicates by metadata.segment_id, so retries reuse
 * the very same id.
 *
 * This file is dependency-free on purpose (only type imports) so it can be
 * tested with plain node (scripts/test-uploadQueue.ts): storage hides behind
 * QueueStore, with an IndexedDB implementation here and an in-memory one in
 * the tests.
 */

export type QueueItem<M = unknown> = {
  id: string
  metadata: M
  blob: Blob
  size: number
  addedAt: number
  /** Failed upload attempts so far (drives the backoff). */
  attempts: number
}

export interface QueueStore<M = unknown> {
  put(item: QueueItem<M>): Promise<void>
  remove(id: string): Promise<void>
  getAll(): Promise<QueueItem<M>[]>
}

export type QueueStats = { count: number; bytes: number }

export const BACKOFF_BASE_MS = 1_000
export const BACKOFF_MAX_MS = 60_000
/** Log a warning (never drop audio) above this much pending data. */
export const STORAGE_WARN_BYTES = 500 * 1024 * 1024

/** 1 s, 2 s, 4 s … capped at 60 s. `attempts` = failures so far (>= 1 after a failure). */
export function backoffDelay(attempts: number): number {
  const exp = Math.max(0, attempts - 1)
  return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.min(exp, 16))
}

/** Oldest first (ties broken by id) — segments are uploaded in recording order. */
export function orderItems<T extends { addedAt: number; id: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.addedAt - b.addedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

export type QueueOptions = {
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  warn?: (message: string) => void
}

type Listener = (stats: QueueStats) => void

export class UploadQueue<M = unknown> {
  private items = new Map<string, QueueItem<M>>()
  /** Earliest time (queue clock) each item may be retried; in memory only. */
  private nextAt = new Map<string, number>()
  private listeners = new Set<Listener>()
  private timer: unknown = null
  private running = false
  private again = false
  private loaded = false
  private warned = false
  private readonly now: () => number
  private readonly setTimer: (fn: () => void, ms: number) => unknown
  private readonly clearTimer: (handle: unknown) => void
  private readonly warn: (message: string) => void

  private readonly store: QueueStore<M>
  private readonly upload: (item: QueueItem<M>) => Promise<unknown>
  private readonly getId: (metadata: M) => string

  constructor(
    store: QueueStore<M>,
    upload: (item: QueueItem<M>) => Promise<unknown>,
    getId: (metadata: M) => string,
    options: QueueOptions = {},
  ) {
    this.store = store
    this.upload = upload
    this.getId = getId
    this.now = options.now ?? (() => Date.now())
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
    this.warn = options.warn ?? ((m) => console.warn(m))
  }

  /** Load what a previous run left behind and start uploading. */
  async start(): Promise<void> {
    if (!this.loaded) {
      try {
        for (const item of await this.store.getAll()) if (!this.items.has(item.id)) this.items.set(item.id, item)
      } catch (error) {
        console.error('[UploadQueue] failed to read stored segments', error)
      }
      this.loaded = true
      this.checkSize()
      this.emit()
    }
    this.kick()
  }

  /** Store first, then try to upload. Resolves once the segment is persisted. */
  async enqueue(metadata: M, blob: Blob): Promise<void> {
    const item: QueueItem<M> = { id: this.getId(metadata), metadata, blob, size: blob.size, addedAt: this.now(), attempts: 0 }
    this.items.set(item.id, item)
    this.emit()
    try {
      await this.store.put(item)
    } catch (error) {
      // Storage unavailable: still keep it in memory and retry from there.
      console.error('[UploadQueue] failed to persist segment (kept in memory)', error)
    }
    this.checkSize()
    this.kick()
  }

  getStats(): QueueStats {
    let bytes = 0
    for (const item of this.items.values()) bytes += item.size
    return { count: this.items.size, bytes }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Retry everything right now (e.g. `online` event) ignoring the backoff. */
  retryNow(): void {
    this.nextAt.clear()
    this.kick()
  }

  /** Resolves true when empty, false after `timeoutMs` still pending. */
  waitForDrain(timeoutMs: number): Promise<boolean> {
    if (this.items.size === 0) return Promise.resolve(true)
    return new Promise((resolve) => {
      let done = false
      const finish = (value: boolean) => {
        if (done) return
        done = true
        off()
        this.clearTimer(handle)
        resolve(value)
      }
      const off = this.subscribe((s) => {
        if (s.count === 0) finish(true)
      })
      const handle = this.setTimer(() => finish(this.items.size === 0), timeoutMs)
    })
  }

  private kick(): void {
    if (this.running) {
      this.again = true
      return
    }
    void this.run()
  }

  private async run(): Promise<void> {
    this.running = true
    if (this.timer !== null) {
      this.clearTimer(this.timer)
      this.timer = null
    }
    try {
      do {
        this.again = false
        for (const item of orderItems([...this.items.values()])) {
          if (!this.items.has(item.id)) continue
          if ((this.nextAt.get(item.id) ?? 0) > this.now()) continue
          try {
            await this.upload(item)
          } catch (error) {
            item.attempts += 1
            const delay = backoffDelay(item.attempts)
            this.nextAt.set(item.id, this.now() + delay)
            console.error(`[UploadQueue] upload failed (attempt ${item.attempts}), retry in ${delay} ms`, error)
            continue
          }
          this.items.delete(item.id)
          this.nextAt.delete(item.id)
          try {
            await this.store.remove(item.id)
          } catch (error) {
            console.error('[UploadQueue] failed to remove stored segment', error)
          }
          this.emit()
        }
      } while (this.again)
    } finally {
      this.running = false
    }
    this.scheduleNext()
  }

  private scheduleNext(): void {
    if (this.timer !== null || this.items.size === 0) return
    let earliest = Infinity
    for (const item of this.items.values()) earliest = Math.min(earliest, this.nextAt.get(item.id) ?? 0)
    const delay = Math.max(0, earliest - this.now())
    this.timer = this.setTimer(() => {
      this.timer = null
      this.kick()
    }, Number.isFinite(delay) ? delay : BACKOFF_BASE_MS)
  }

  private checkSize(): void {
    const { bytes } = this.getStats()
    if (bytes > STORAGE_WARN_BYTES && !this.warned) {
      this.warned = true
      this.warn(`[UploadQueue] ${Math.round(bytes / 1024 / 1024)} MB of audio waiting to upload (nothing is dropped)`)
    } else if (bytes <= STORAGE_WARN_BYTES) this.warned = false
  }

  private emit(): void {
    const stats = this.getStats()
    for (const listener of this.listeners) listener(stats)
  }
}

// ── IndexedDB store ───────────────────────────────────────────────────────────

const DB_NAME = 'kbox-upload-queue'
const STORE = 'segments'

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export class IndexedDbStore<M = unknown> implements QueueStore<M> {
  private db: Promise<IDBDatabase> | null = null

  private open(): Promise<IDBDatabase> {
    if (!this.db) {
      this.db = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1)
        req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' })
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => {
          this.db = null
          reject(req.error)
        }
      })
    }
    return this.db
  }

  async put(item: QueueItem<M>): Promise<void> {
    const db = await this.open()
    await wrap(db.transaction(STORE, 'readwrite').objectStore(STORE).put(item))
  }

  async remove(id: string): Promise<void> {
    const db = await this.open()
    await wrap(db.transaction(STORE, 'readwrite').objectStore(STORE).delete(id))
  }

  async getAll(): Promise<QueueItem<M>[]> {
    const db = await this.open()
    return wrap(db.transaction(STORE, 'readonly').objectStore(STORE).getAll() as IDBRequest<QueueItem<M>[]>)
  }
}
