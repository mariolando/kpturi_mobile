import { Capacitor } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { KpturiRecorder } from '../plugins/kpturiRecorder'
import { KpturiCall } from '../plugins/kpturiCall'
import { initialDraft } from './appHelpers'
import { createCallRecorder } from './callRecording'
import { resumeWebMic, suspendWebMic } from './webMic'
import { authFetch, kpturiApi } from './api'
import { currentOrg, getPhoneDeviceId, me } from './auth'
import { createMeetingRecorder } from './meetingRecorder'
import { audioQueue, commandOutbox } from './queues'
import { mobileHub } from './hub'
import { createPresence } from './presence'
import { clock } from './clock'
import type { SegmentMetadata } from './diskQueue'
import { meetingMicSetting, meetingUsesExternal } from './micRouting'
import { isAssistantCapture } from './nativeChunk'

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(typeof body?.detail === 'string' ? body.detail : `HTTP ${res.status}`)
  return body as T
}

function post(path: string, body: unknown): Promise<Response> {
  return authFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
}

export type ActiveSession = {
  session_id: string
  title: string
  tipo?: string | null
  tipo_auto?: string | null
  started_at?: string | null
  created_by_name: string
  can_end: boolean
}

export const mobileApi = {
  registerDevice: (body: object) => post('/mobile/devices/register', body).then(json),
  registerMic: (phoneId: string, body: object) => post(`/mobile/devices/${encodeURIComponent(phoneId)}/mics`, body).then(json),
  activeSessions: () => {
    const org = currentOrg()
    return authFetch(`/mobile/sessions/active${org && me()?.role === 'admin' ? `?organization_id=${encodeURIComponent(org)}` : ''}`).then((r) => json<ActiveSession[]>(r))
  },
  join: (sessionId: string, deviceId: string) => post(`/mobile/sessions/${encodeURIComponent(sessionId)}/join`, { device_id: deviceId }).then((r) => json<{ session_id: string; status: string }>(r)),
  sessionStatus: (sessionId: string) => authFetch(`/mobile/sessions/${encodeURIComponent(sessionId)}/status`).then((r) => json<{ status: string }>(r)),
}

export const meeting = createMeetingRecorder({
  recorder: KpturiRecorder,
  api: {
    registerDevice: mobileApi.registerDevice,
    registerMic: mobileApi.registerMic,
    voiceTuning: async () => (await kpturiApi.assistantContext()).voice_tuning ?? null,
    sessionStatus: mobileApi.sessionStatus,
    endSession: (id, opts) =>
      authFetch(`/assistant/end/${encodeURIComponent(id)}${opts?.answered === false ? '?answered=false' : ''}`, { method: 'POST' }),
  },
  queue: audioQueue,
  outbox: commandOutbox,
  deviceId: getPhoneDeviceId,
  me,
  org: currentOrg,
  platform: () => Capacitor.getPlatform(),
  hub: mobileHub,
  webMic: { suspend: (r) => suspendWebMic(r), resume: resumeWebMic },
  hasExternalInput: async () => (await KpturiRecorder.listInputs()).inputs.some((i) => !i.builtin),
  preferExternal: () => meetingUsesExternal(meetingMicSetting(), true),
  clock: () => clock.metadata(),
  discard: async (filePath) => {
    if (!Capacitor.isNativePlatform()) return
    for (const path of [filePath, filePath.replace(/\.[^./]+$/, '.json')]) {
      await Filesystem.deleteFile({ path, directory: Directory.Data }).catch(() => undefined)
    }
  },
})

/** User setting "viva-voz automático nas ligações gravadas" (default off). */
export const CALL_SPEAKER_KEY = 'call.speaker'

export function callSpeaker(): boolean {
  try {
    return localStorage.getItem(CALL_SPEAKER_KEY) === '1'
  } catch {
    return false
  }
}

/** "Ligar e gravar" (Android apk build only — see callRecordingAvailable). */
export const callRecorder = createCallRecorder({
  call: KpturiCall,
  startSession: async (title, contactName) => {
    // Segments of the call come from this phone's channel 0 (see meetingRecorder).
    const deviceId = `${await getPhoneDeviceId()}:ch0`
    const r = await kpturiApi.assistantStart(
      { ...initialDraft, title, organization_id: currentOrg() },
      { notifyDevices: false, call: { contactName, deviceId } },
    )
    return r.session_id
  },
  meeting,
  org: currentOrg,
  speaker: callSpeaker,
})

/**
 * Segments the native recorder finished while the app was killed never
 * reached JS: their sidecar `<uuid>.json` is still next to the `.ogg`.
 * Queue them now (the queue ignores ids it already has).
 */
export async function recoverOrphanSegments(): Promise<number> {
  if (!Capacitor.isNativePlatform()) return 0
  let names: string[]
  try {
    names = (await Filesystem.readdir({ path: 'recordings', directory: Directory.Data })).files.map((f) => f.name)
  } catch {
    return 0
  }
  const files = new Set(names)
  const phoneId = await getPhoneDeviceId()
  let recovered = 0
  for (const name of names.filter((n) => n.endsWith('.json'))) {
    const base = name.slice(0, -5)
    const path = `recordings/${name}`
    if (!files.has(`${base}.ogg`)) {
      await Filesystem.deleteFile({ path, directory: Directory.Data }).catch(() => undefined)
      continue
    }
    try {
      const raw = await Filesystem.readFile({ path, directory: Directory.Data, encoding: Encoding.UTF8 })
      const s = JSON.parse(typeof raw.data === 'string' ? raw.data : await raw.data.text())
      if (isAssistantCapture(s.sessionId)) {
        // Assistant command capture left behind (app killed): never meeting audio.
        for (const p of [path, `recordings/${base}.ogg`]) await Filesystem.deleteFile({ path: p, directory: Directory.Data }).catch(() => undefined)
        continue
      }
      const metadata: SegmentMetadata = {
        segment_id: base,
        device_id: `${s.deviceId || phoneId}:ch${s.channel ?? 0}`,
        session_id: s.sessionId,
        started_at: s.startedAt,
        duration_seconds: s.durationSeconds,
        sample_rate: s.sampleRate ?? 16000, // older sidecars were always 16 kHz
        channels: 1,
        pcm_size_bytes: s.pcmSizeBytes,
        ...clock.metadata(),
      }
      await audioQueue.enqueue({ filePath: `recordings/${base}.ogg`, metadata })
      recovered += 1
    } catch (err) {
      console.warn('[meeting] sidecar ilegível', name, err)
    }
  }
  return recovered
}

/** Heartbeat so the portal shows this phone (and its mics) as online. */
export const presence = createPresence({
  register: () => meeting.register(),
  push: async (deviceId, body) => {
    const res = await authFetch(`/mobile/devices/${encodeURIComponent(deviceId)}/status`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
  },
  state: () => {
    const hub = mobileHub()
    return {
      recording: meeting.active(),
      sessionId: meeting.sessionId(),
      channels: hub ? hub.channelConfig().length : 1,
      speaker: me()?.name ?? '',
    }
  },
})
