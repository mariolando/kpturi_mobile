import { Capacitor } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { authFetch } from './api'
import { refreshSession } from './auth'
import { CommandOutbox } from './commandOutbox'
import { clock } from './clock'
import { DiskQueue, memoryFs, type QueueFs } from './diskQueue'
import { webRecordings } from '../plugins/kpturiRecorder/web'

/** Files in the app's private data directory (paths are relative to it). */
const capacitorFs: QueueFs = {
  async readText(path) {
    try {
      const r = await Filesystem.readFile({ path, directory: Directory.Data, encoding: Encoding.UTF8 })
      return typeof r.data === 'string' ? r.data : await r.data.text()
    } catch {
      return null
    }
  },
  async writeText(path, data) {
    await Filesystem.writeFile({ path, data, directory: Directory.Data, encoding: Encoding.UTF8, recursive: true })
  },
  async rename(from, to) {
    const dir = to.split('/').slice(0, -1).join('/')
    if (dir) await Filesystem.mkdir({ path: dir, directory: Directory.Data, recursive: true }).catch(() => undefined)
    await Filesystem.rename({ from, to, directory: Directory.Data, toDirectory: Directory.Data })
  },
  async remove(path) {
    await Filesystem.deleteFile({ path, directory: Directory.Data })
  },
  async readBlob(path) {
    const { uri } = await Filesystem.getUri({ path, directory: Directory.Data })
    const res = await fetch(Capacitor.convertFileSrc(uri))
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return res.blob()
  },
}

/** Browser development: index in memory, audio from the web recorder. */
function webFs(): QueueFs {
  const mem = memoryFs()
  return {
    ...mem,
    readBlob: async (path) => webRecordings.get(path) ?? mem.readBlob(path),
    remove: async (path) => { webRecordings.delete(path); await mem.remove(path) },
    rename: async (from, to) => {
      const blob = webRecordings.get(from)
      if (blob) { webRecordings.set(to, blob); webRecordings.delete(from); return }
      await mem.rename(from, to)
    },
  }
}

/** Recorded segments → POST /mobile/audio/ingest with the user's login. */
export const audioQueue = new DiskQueue({
  fs: Capacitor.isNativePlatform() ? capacitorFs : webFs(),
  refresh: refreshSession,
  send: (entry, audio) => {
    const form = new FormData()
    form.append('audio', audio, `${entry.id}.ogg`)
    form.append('metadata', new Blob([JSON.stringify(entry.metadata)], { type: 'application/json' }), 'metadata.json')
    return authFetch('/mobile/audio/ingest', { method: 'POST', body: form })
  },
})

export const commandOutbox = new CommandOutbox({
  send: (cmd) =>
    authFetch(
      `/assistant/end/${encodeURIComponent(cmd.session_id)}${cmd.answered === false ? '?answered=false' : ''}`,
      { method: 'POST' },
    ),
})

let started = false
/** Idempotent: sends leftovers from previous runs, retries on network/login. */
export function startQueues(): void {
  if (started) return
  started = true
  window.addEventListener('online', () => { audioQueue.retryNow(); void commandOutbox.flush(); void clock.measure() })
  clock.start()
  window.addEventListener('auth:login', () => { audioQueue.resumeAfterLogin(); void commandOutbox.flush() })
  void audioQueue.start().then(() => import('./meeting')).then((m) => m.recoverOrphanSegments())
  void commandOutbox.flush()
}
