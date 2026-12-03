/**
 * Disk-backed queue of recorded audio segments (files written by the native
 * recorder). The index lives in `queue/index.json` and is written atomically
 * (`.tmp` + rename), so a segment is never lost when the system kills the app:
 * leftovers are sent on the next start. The server de-duplicates by
 * segment_id, so retries reuse the same metadata.
 *
 * Rules: network error / 5xx / 408 / 429 → retry with backoff (2 s … 300 s,
 * forever); 401 → renew the login, or pause until the next login;
 * 2xx → delete file and entry; other 4xx (404, 409…) → move the file to
 * `queue/rejected/` and log it, never delete.
 */

export type RefreshResult = 'ok' | 'expired' | 'unavailable'

export type SegmentMetadata = {
  segment_id: string
  device_id: string
  session_id: string
  started_at: string
  duration_seconds: number
  [key: string]: unknown
}

export type QueueEntry = { id: string; filePath: string; metadata: SegmentMetadata; addedAt: number; attempts: number }

export interface QueueFs {
  readText(path: string): Promise<string | null>
  writeText(path: string, data: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  remove(path: string): Promise<void>
  readBlob(path: string): Promise<Blob>
}

export const BACKOFF_BASE_MS = 2_000
export const BACKOFF_MAX_MS = 300_000

/** 2 s, 4 s, 8 s … capped at 300 s (`attempts` = failures so far, ≥ 1). */
export function backoffDelay(attempts: number): number {
  return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.min(Math.max(0, attempts - 1), 20))
}

const INDEX = 'queue/index.json'
/** The native recorder writes `<uuid>.json` next to each `<uuid>.ogg`. */
const sidecar = (path: string) => path.replace(/\.[^./]+$/, '.json')
const REJECTED = 'queue/rejected'

type Options = {
  fs: QueueFs
  send: (entry: QueueEntry, audio: Blob) => Promise<Response>
  refresh: () => Promise<RefreshResult>
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  log?: (message: string, extra?: unknown) => void
}

type Listener = (pending: number) => void

export class DiskQueue {
  private entries: QueueEntry[] | null = null
  private running = false
  private started = false
  private pausedForLogin = false
  private timer: unknown = null
  private loop: Promise<void> = Promise.resolve()
  private listeners = new Set<Listener>()
  private readonly opts: Required<Options>

  constructor(opts: Options) {
    this.opts = {
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      log: (m, e) => console.warn(`[diskQueue] ${m}`, e ?? ''),
      ...opts,
    }
  }

  private async load(): Promise<QueueEntry[]> {
    if (this.entries) return this.entries
    const raw = await this.opts.fs.readText(INDEX)
    let parsed: QueueEntry[] = []
    try {
      parsed = raw ? (JSON.parse(raw) as QueueEntry[]) : []
    } catch (err) {
      this.opts.log('índice corrompido; começando vazio', err)
    }
    this.entries ??= parsed
    return this.entries
  }

  private async save(): Promise<void> {
    const data = JSON.stringify(this.entries ?? [])
    await this.opts.fs.writeText(`${INDEX}.tmp`, data)
    await this.opts.fs.rename(`${INDEX}.tmp`, INDEX)
    const n = this.entries?.length ?? 0
    this.listeners.forEach((l) => l(n))
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async pending(): Promise<number> {
    return (await this.load()).length
  }

  async enqueue(item: { filePath: string; metadata: SegmentMetadata }): Promise<void> {
    const entries = await this.load()
    if (entries.some((e) => e.id === item.metadata.segment_id)) return
    entries.push({ id: item.metadata.segment_id, filePath: item.filePath, metadata: item.metadata, addedAt: Date.now(), attempts: 0 })
    await this.save()
    this.kick()
  }

  async start(): Promise<void> {
    this.started = true
    await this.load()
    this.kick()
  }

  stop(): void {
    this.started = false
    if (this.timer !== null) this.opts.clearTimer(this.timer)
    this.timer = null
  }

  /** Network back / app in the foreground: try now instead of waiting. */
  retryNow(): void {
    if (this.timer !== null) this.opts.clearTimer(this.timer)
    this.timer = null
    this.kick()
  }

  resumeAfterLogin(): void {
    this.pausedForLogin = false
    this.kick()
  }

  /** Resolves when the current sending pass is over (used by tests). */
  idle(): Promise<void> {
    return this.loop
  }

  private kick(): void {
    if (!this.started || this.running || this.pausedForLogin || this.timer !== null) return
    this.running = true
    this.loop = this.drain().finally(() => { this.running = false })
  }

  private schedule(ms: number): void {
    this.timer = this.opts.setTimer(() => {
      this.timer = null
      this.kick()
    }, ms)
  }

  private async drain(): Promise<void> {
    const entries = await this.load()
    while (this.started && entries.length > 0) {
      const entry = entries[0]
      const outcome = await this.sendOne(entry)
      if (outcome === 'done' || outcome === 'rejected') {
        entries.shift()
        await this.save()
        continue
      }
      if (outcome === 'auth') {
        const renewed = await this.opts.refresh()
        if (renewed === 'ok') continue
        if (renewed === 'expired') {
          this.pausedForLogin = true
          return
        }
        // Couldn't reach the server to renew: same backoff as a network error.
      }
      entry.attempts += 1
      await this.save()
      this.schedule(backoffDelay(entry.attempts))
      return
    }
  }

  private async sendOne(entry: QueueEntry): Promise<'done' | 'retry' | 'auth' | 'rejected'> {
    let audio: Blob
    try {
      audio = await this.opts.fs.readBlob(entry.filePath)
    } catch (err) {
      this.opts.log(`arquivo do trecho ${entry.id} sumiu; entrada descartada`, err)
      return 'rejected'
    }
    let res: Response
    try {
      res = await this.opts.send(entry, audio)
    } catch {
      return 'retry'
    }
    if (res.ok) {
      await this.opts.fs.remove(entry.filePath).catch(() => undefined)
      await this.opts.fs.remove(sidecar(entry.filePath)).catch(() => undefined)
      return 'done'
    }
    if (res.status === 401) return 'auth'
    if (res.status >= 500 || res.status === 408 || res.status === 429) return 'retry'
    const name = entry.filePath.split('/').pop() || `${entry.id}.ogg`
    await this.opts.fs.rename(entry.filePath, `${REJECTED}/${name}`).catch((err) => this.opts.log('falha ao mover recusado', err))
    await this.opts.fs.rename(sidecar(entry.filePath), `${REJECTED}/${sidecar(name)}`).catch(() => undefined)
    this.opts.log(`trecho ${entry.id} recusado pelo servidor (HTTP ${res.status}); guardado em ${REJECTED}`)
    return 'rejected'
  }
}

/** In-memory QueueFs (tests and browser development). */
export function memoryFs(initial: Record<string, string> = {}): QueueFs & { exists(path: string): boolean } {
  const files = new Map(Object.entries(initial))
  return {
    exists: (p) => files.has(p),
    readText: async (p) => files.get(p) ?? null,
    writeText: async (p, d) => { files.set(p, d) },
    rename: async (a, b) => {
      if (!files.has(a)) throw new Error(`missing ${a}`)
      files.set(b, files.get(a)!)
      files.delete(a)
    },
    remove: async (p) => { files.delete(p) },
    readBlob: async (p) => {
      if (!files.has(p)) throw new Error(`missing ${p}`)
      return new Blob([files.get(p)!])
    },
  }
}
