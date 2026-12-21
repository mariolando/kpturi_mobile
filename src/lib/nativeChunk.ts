/**
 * One assistant "chunk" (wake word / command) captured by the NATIVE recorder
 * on an external input: the WebView cannot open USB audio inputs. Resolves
 * with the first VAD segment (or silence on timeout) in the same shape the
 * WebView capture returns. The segment file never leaves the phone as
 * meeting audio: it is read and deleted right here.
 */
import type { PluginListenerHandle } from '@capacitor/core'
import type { KpturiRecorderPlugin, LevelEvent, SegmentReady } from '../plugins/kpturiRecorder/definitions'
import type { ChunkResult } from './appHelpers'

/** sessionId of these captures; recoverOrphanSegments throws such leftovers away. */
export const ASSISTANT_CAPTURE_SESSION = 'assistant-cmd'
export const isAssistantCapture = (sessionId: unknown): boolean => typeof sessionId === 'string' && sessionId.startsWith(ASSISTANT_CAPTURE_SESSION)

/** Grace after maxMs for the native side to cut and encode the last segment. */
export const TIMEOUT_MARGIN_MS = 1500

export type NativeChunkDeps = {
  recorder: Pick<KpturiRecorderPlugin, 'start' | 'stop' | 'addListener'>
  deviceId: () => Promise<string>
  readBlob: (filePath: string) => Promise<Blob>
  /** Deletes the .ogg and its .json sidecar. */
  discard: (filePath: string) => Promise<void>
  now?: () => number
  setTimeout?: (fn: () => void, ms: number) => unknown
  clearTimeout?: (h: unknown) => void
}

export type NativeChunkOptions = {
  maxMs: number
  inputId: string
  vad: { speechRms: number; minPeakRms: number; silenceMs: number }
  onLevel?: (rms: number) => void
  /** Receives a function that ends the capture right away (resolves as silence). */
  registerAbort?: (abort: () => void) => void
}

export async function recordNativeChunk(deps: NativeChunkDeps, o: NativeChunkOptions): Promise<ChunkResult> {
  const now = deps.now ?? (() => performance.now())
  const setT = deps.setTimeout ?? ((fn: () => void, ms: number) => globalThis.setTimeout(fn, ms))
  const clearT = deps.clearTimeout ?? ((h: unknown) => globalThis.clearTimeout(h as number))
  const segments: SegmentReady[] = []
  let wake: () => void = () => undefined
  const done = new Promise<void>((resolve) => { wake = resolve })
  let timer: unknown = null
  let handles: PluginListenerHandle[] = []
  let started = false
  try {
    handles = [
      await deps.recorder.addListener('segment', (s: SegmentReady) => { segments.push(s); wake() }),
      await deps.recorder.addListener('level', (l: LevelEvent) => o.onLevel?.(l.rms)),
      await deps.recorder.addListener('error', () => undefined),
    ]
    o.registerAbort?.(wake)
    started = true
    await deps.recorder.start({
      sessionId: ASSISTANT_CAPTURE_SESSION,
      deviceId: await deps.deviceId(),
      bitrate: 32000,
      multichannel: false,
      inputId: o.inputId,
      meterOnly: false,
      vad: { ...o.vad, maxSegmentMs: o.maxMs },
    })
    timer = setT(wake, o.maxMs + TIMEOUT_MARGIN_MS)
    await done
  } finally {
    if (timer !== null) clearT(timer)
    // stop() flushes a segment still in progress; keep listening until then.
    if (started) await deps.recorder.stop().catch(() => undefined)
    await Promise.all(handles.map((h) => h.remove().catch(() => undefined)))
  }
  const endedAt = now()
  const [first, ...extra] = segments
  await Promise.all(extra.map((s) => deps.discard(s.filePath).catch(() => undefined)))
  if (!first) return { blob: new Blob([], { type: 'audio/ogg' }), heardSpeech: false, speechStartAt: 0, speechEndAt: 0 }
  try {
    const blob = await deps.readBlob(first.filePath)
    const speechEndAt = endedAt - o.vad.silenceMs
    return { blob, heardSpeech: true, speechStartAt: speechEndAt - first.durationSeconds * 1000, speechEndAt }
  } finally {
    await deps.discard(first.filePath).catch(() => undefined)
  }
}
