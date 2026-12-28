/**
 * Records the meeting with the phone's own microphone through the native
 * recorder: registers this phone (and its mic, owned by whoever is logged
 * in), queues every segment on disk for upload, and watches the session
 * status so recording stops when someone else ends it.
 */
import type { PluginListenerHandle } from '@capacitor/core'
import type { Me } from './auth'
import type { Command } from './commandOutbox'
import type { SegmentMetadata } from './diskQueue'
import type { InputChanged, KpturiRecorderPlugin, LevelEvent, SegmentReady } from '../plugins/kpturiRecorder/definitions'

export type MeetingDeps = {
  recorder: Pick<KpturiRecorderPlugin, 'start' | 'stop' | 'addListener'>
  api: {
    registerDevice(body: { device_id: string; name: string; platform: string; organization_id: string | null }): Promise<unknown>
    registerMic(phoneId: string, body: { mic_id: string; name: string }): Promise<unknown>
    voiceTuning(): Promise<{ vad_silence_ms?: number; vad_speech_rms?: number; vad_min_peak_rms?: number } | null>
    sessionStatus(sessionId: string): Promise<{ status: string }>
    endSession(sessionId: string, opts?: { answered?: boolean }): Promise<Response>
  }
  queue: { enqueue(item: { filePath: string; metadata: SegmentMetadata }): Promise<void> }
  /** Deletes a segment the hub dropped (file + sidecar), so it is never recovered later. */
  discard?: (filePath: string) => Promise<void>
  outbox: { push(cmd: Command): Promise<void> }
  deviceId: () => Promise<string>
  me: () => Me | null
  org: () => string | null
  platform: () => string
  setInterval?: (fn: () => void, ms: number) => unknown
  clearInterval?: (handle: unknown) => void
  /** Clock offset vs the server for the segment metadata. */
  clock?: () => { clock_synced: boolean; clock_offset_ms: number }
  /** Multichannel USB interface as a hub (mobileHub), when switched on. */
  hub?: () => HubLike | null
  /** The WebView's own mic (voice assistant) — released while an external mic records (see webMic.ts). */
  webMic?: { suspend(reason: string): Promise<void>; resume(reason: string): void }
  /** True when a USB / wired mic is plugged in (the recorder will pick it). */
  hasExternalInput?: () => Promise<boolean>
  /** User setting "Gravar reuniões por": false = always the phone's own mic (default true). */
  preferExternal?: () => boolean
}

export type HubLike = {
  setup(channels: number): Promise<void>
  expectedChannels(): number
  started(channels: number, inputName: string): void
  onLevel(l: LevelEvent): void
  onInputChanged(i: InputChanged): void
  /** Metadata to upload, or null (muted channel / bleed of another mic). */
  onSegment(s: SegmentReady, base: SegmentMetadata): SegmentMetadata | null
}

export const STATUS_POLL_MS = 5000
export const MAX_SEGMENT_MS = 30_000

export function createMeetingRecorder(deps: MeetingDeps) {
  const every = deps.setInterval ?? ((fn: () => void, ms: number) => window.setInterval(fn, ms))
  const cancel = deps.clearInterval ?? ((h: unknown) => window.clearInterval(h as number))
  let sessionId = ''
  let phoneId = ''
  let poll: unknown = null
  let handles: PluginListenerHandle[] = []
  let running = false
  let lastVoiceAt = 0
  let hub: HubLike | null = null
  let callMode = false
  const inputListeners = new Set<(i: InputChanged) => void>()
  const levelListeners = new Set<(l: LevelEvent) => void>()

  /** Registers this phone and its mic in the organization (idempotent). */
  async function register(): Promise<string> {
    phoneId = await deps.deviceId()
    const me = deps.me()
    const name = me?.name || 'Usuário'
    await deps.api.registerDevice({ device_id: phoneId, name: `Celular de ${name}`, platform: deps.platform(), organization_id: deps.org() })
    await deps.api.registerMic(phoneId, { mic_id: 'ch0', name })
    return phoneId
  }

  function onSegment(s: SegmentReady): void {
    const segmentId = (s.filePath.split('/').pop() || '').replace(/\.[^.]+$/, '') || crypto.randomUUID()
    const base: SegmentMetadata = {
      segment_id: segmentId,
      device_id: `${phoneId}:ch${s.channel}`,
      session_id: sessionId,
      // A recorded phone call has both voices on this mic: the server splits them.
      speaker_name: callMode ? '' : (deps.me()?.name ?? ''),
      started_at: s.startedAt,
      duration_seconds: s.durationSeconds,
      sample_rate: s.sampleRate,
      channels: s.channels,
      pcm_size_bytes: s.pcmSizeBytes,
      ...(deps.clock?.() ?? {}),
    }
    const metadata = hub ? hub.onSegment(s, base) : base
    if (metadata) void deps.queue.enqueue({ filePath: s.filePath, metadata })
    else void deps.discard?.(s.filePath).catch(() => undefined)
  }

  let webMicHeld = false

  async function stopRecorder(): Promise<void> {
    if (poll !== null) cancel(poll)
    poll = null
    if (!running) return
    running = false
    await deps.recorder.stop().catch((err) => console.error('[meetingRecorder] stop', err))
    // Keep the listeners until stop() resolved: the last segments arrive then.
    await Promise.all(handles.map((h) => h.remove()))
    handles = []
    if (webMicHeld) {
      webMicHeld = false
      deps.webMic?.resume('meeting')
    }
  }

  return {
    register,
    active: () => running,
    sessionId: () => (running ? sessionId : ''),
    lastVoiceAt: () => lastVoiceAt,
    /** The input in use (reported at start and whenever the route changes). */
    onInput(cb: (i: InputChanged) => void): () => void {
      inputListeners.add(cb)
      return () => inputListeners.delete(cb)
    },
    onLevel(cb: (l: LevelEvent) => void): () => void {
      levelListeners.add(cb)
      return () => levelListeners.delete(cb)
    },

    async begin(id: string, opts: { onEnded: () => void; onError?: (message: string) => void; callMode?: boolean }): Promise<{ channels: number; inputName: string }> {
      if (running) await stopRecorder()
      sessionId = id
      callMode = opts.callMode ?? false
      await register()
      hub = callMode ? null : (deps.hub?.() ?? null)
      if (hub) await hub.setup(hub.expectedChannels())
      const tuning = (await deps.api.voiceTuning().catch(() => null)) ?? {}
      handles = [
        await deps.recorder.addListener('segment', onSegment),
        await deps.recorder.addListener('level', (l: LevelEvent) => {
          if (l.speaking) lastVoiceAt = Date.now()
          hub?.onLevel(l)
          levelListeners.forEach((cb) => cb(l))
        }),
        await deps.recorder.addListener('inputChanged', (i: InputChanged) => (hub?.onInputChanged(i), inputListeners.forEach((cb) => cb(i)))),
        await deps.recorder.addListener('error', (e: { message: string }) => opts.onError?.(e.message)),
      ]
      // An external mic is only honoured when the WebView is not holding the
      // phone's mic (Android routes every capture of the app to the same one).
      const preferExternal = deps.preferExternal?.() ?? true
      if (!callMode && preferExternal && deps.webMic && (await deps.hasExternalInput?.().catch(() => false))) {
        await deps.webMic.suspend('meeting')
        webMicHeld = true
      }
      let started: { channels: number; inputName: string }
      try {
        started = await deps.recorder.start({
        sessionId: id,
        deviceId: phoneId,
        bitrate: 48000, // 48 kHz voice: clear playback in the portal
        multichannel: hub !== null,
        ...(callMode ? { callMode: true } : {}),
        ...(preferExternal ? {} : { preferExternal: false }),
        vad: {
          // A phone call is far quieter than a meeting mic (≈0.003–0.02 RMS
          // while talking): record all of it, cut only every MAX_SEGMENT_MS.
          speechRms: callMode ? 0 : (tuning.vad_speech_rms ?? 0.02),
          minPeakRms: callMode ? 0 : (tuning.vad_min_peak_rms ?? 0.03),
          silenceMs: tuning.vad_silence_ms ?? 900,
          maxSegmentMs: MAX_SEGMENT_MS,
        },
        })
      } catch (err) {
        if (webMicHeld) {
          webMicHeld = false
          deps.webMic?.resume('meeting')
        }
        throw err
      }
      hub?.started(started.channels, started.inputName)
      running = true
      poll = every(() => {
        deps.api.sessionStatus(id).then(async (s) => {
          if (s.status !== 'ended' || !running || sessionId !== id) return
          await stopRecorder()
          opts.onEnded()
        }).catch(() => undefined)
      }, STATUS_POLL_MS)
      return started
    },

    /** Stops recording; the disk queue keeps sending what is left. */
    finish: stopRecorder,

    /** Ends the session on the server; offline → kept in the command outbox. */
    async end(id: string, opts?: { answered?: boolean }): Promise<{ queued: boolean; body?: any }> {
      let res: Response
      try {
        res = await (opts ? deps.api.endSession(id, opts) : deps.api.endSession(id))
      } catch {
        res = new Response(null, { status: 503 })
      }
      if (res.status >= 500) {
        await stopRecorder()
        await deps.outbox.push({
          kind: 'end',
          session_id: id,
          at: new Date().toISOString(),
          ...(opts?.answered === undefined ? {} : { answered: opts.answered }),
        })
        return { queued: true }
      }
      const body = await res.json().catch(() => null)
      // Refused (e.g. not the creator): the meeting goes on, keep recording.
      if (!res.ok) throw new Error(typeof body?.detail === 'string' ? body.detail : `HTTP ${res.status}`)
      await stopRecorder()
      return { queued: false, body }
    },
  }
}

export type MeetingRecorder = ReturnType<typeof createMeetingRecorder>
