export type AssistantTipoOption = { value: string; label: string }

export type AssistantOrganization = {
  id: string
  name: string
  code: string
  vertical: string
  mic_control_mode: string
  tipos: AssistantTipoOption[]
}

export type AssistantDevice = {
  device_id: string
  name: string
  location: string
  organization_id?: string | null
  organization_name?: string | null
  online: boolean
  recording: boolean
  defect: boolean
}

export type OfflineAdminSecret = { salt: string; iterations: number; hash: string }

export type AssistantContext = {
  organizations: AssistantOrganization[]
  devices: AssistantDevice[]
  wake_word: string
  /** This KBOX's name — it is also its wake word (default "KBOX"). */
  device_name?: string | null
  /** PBKDF2 hash of the offline admin password (checked locally when offline). */
  offline_admin?: OfflineAdminSecret | null
  /** "Respostas por voz" in the portal — when false the totem stays silent. */
  voice_enabled: boolean
  /** Voice capture/VAD tuning set in the portal. Optional: older servers
   *  don't send it (and may omit fields) — see DEFAULT_VOICE_TUNING. */
  voice_tuning?: Partial<VoiceTuning> | null
}

export type VoiceTuning = {
  /** Silence after speech that closes a recording chunk (VAD). */
  vad_silence_ms: number
  /** RMS above which a frame counts as speech. */
  vad_speech_rms: number
  /** Peak RMS below which a whole chunk is treated as silence (not uploaded). */
  vad_min_peak_rms: number
  /** Max length of each wake-word listening chunk. */
  wake_chunk_ms: number
  /** Max length of a spoken command. */
  command_max_ms: number
  /** Delay between hearing the wake word and opening the conversation. */
  wake_reply_delay_ms: number
  /** What the assistant says right after the wake word. */
  greeting_text: string
}

export const DEFAULT_VOICE_TUNING: VoiceTuning = {
  vad_silence_ms: 650,
  vad_speech_rms: 0.015,
  vad_min_peak_rms: 0.008,
  wake_chunk_ms: 3500,
  command_max_ms: 8000,
  wake_reply_delay_ms: 600,
  greeting_text: 'Oi! Pode falar, estou ouvindo.',
}

/** Server values over the defaults, ignoring missing/invalid fields. */
export function resolveVoiceTuning(raw: Partial<VoiceTuning> | null | undefined): VoiceTuning {
  const out: VoiceTuning = { ...DEFAULT_VOICE_TUNING }
  if (!raw) return out
  const numeric = ['vad_silence_ms', 'vad_speech_rms', 'vad_min_peak_rms', 'wake_chunk_ms', 'command_max_ms', 'wake_reply_delay_ms'] as const
  for (const key of numeric) {
    const v = raw[key]
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[key] = v
  }
  if (typeof raw.greeting_text === 'string' && raw.greeting_text.trim()) out.greeting_text = raw.greeting_text.trim()
  return out
}

export type RemoteGuest = { name: string; email: string }

// Mirrors exactly the fields the KPTURI web UI uses to create/start a
// session (SessionCreateRequest / StartSessionRequest) plus the optional
// external-guest list (same shape used by /remote-links).
export type AssistantDraft = {
  title: string
  organization_id: string | null
  organization_name: string
  tipo: string | null
  session_number: number | null
  secretary_name: string
  secretary_cpf: string
  has_external_guests: boolean
  remote_guests: RemoteGuest[]
  send_guest_email: boolean
}

export type AssistantMessage = { role: 'assistant' | 'user'; content: string }

export type InterpretResponse = {
  draft: AssistantDraft
  reply: string
  missing_fields: string[]
  ready: boolean
}

export type AssistantTurnResponse = InterpretResponse & {
  text: string
  audio_base64?: string | null
}

export type GuestLink = {
  id: string
  speaker_name: string
  speaker_email: string
  password: string
  link_url: string
  email_error?: string
}

export type AssistantStartResponse = {
  session_id: string
  title: string
  status: string
  guest_links: GuestLink[]
}

export type MicStatusPush = {
  session_id: string
  session_status: 'draft' | 'active' | 'ended'
  speaker_name?: string
  mic_enabled?: boolean
  recording: boolean
  defect?: boolean
}

export type IngestMetadata = {
  segment_id: string
  device_id: string
  session_id: string
  speaker_name?: string
  is_substitute?: boolean
  started_at: string
  duration_seconds: number
  sample_rate: number
  channels: number
  pcm_size_bytes: number
  clock_synced?: boolean
  clock_offset_ms?: number
}

export type SetupParticipantState = { name: string; mic_number: number; user_id?: string | null; role: string }
export type SetupState = {
  step: string
  tipo: string | null
  tipo_label: string | null
  cliente: string | null
  presidente: { name: string; user_id?: string | null } | null
  quantidade: number | null
  participants: SetupParticipantState[]
  pending: string[]
  done: boolean
  [key: string]: unknown
}
export type SetupTurn = { state: SetupState; reply: string; audio_base64?: string | null }
export type MicSlot = { number: number; device_id: string }
export type SetupParticipant = { device_id: string; name: string; user_id?: string | null; role: string }

import { BASE_URL } from './config'
import { getAccessToken, refreshSession } from './auth'

export { BASE_URL }

/**
 * Fetch with the user's access token. A 401 renews the token once and
 * retries; if renewing fails, `auth:expired` sends the app back to login.
 */
export async function authFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const send = async () => {
    const token = await getAccessToken()
    return fetch(`${BASE_URL}${path}`, {
      ...init,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...((init.headers as Record<string, string>) ?? {}) },
    })
  }
  const first = await send()
  if (first.status !== 401) return first
  const renewed = await refreshSession()
  if (renewed === 'ok') {
    const second = await send()
    if (second.status !== 401) return second
  }
  // Network down while renewing: keep the login, the caller retries later.
  if (renewed !== 'unavailable') window.dispatchEvent(new Event('auth:expired'))
  return first
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const isForm = init?.body instanceof FormData
  const response = await authFetch(path, {
    ...init,
    headers: {
      ...(isForm ? {} : { 'Content-Type': 'application/json' }),
      ...((init?.headers as Record<string, string>) ?? {}),
    },
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(body?.detail ?? `HTTP ${response.status}`)
  }
  if (response.status === 204) return undefined as T
  const text = await response.text()
  return text ? (JSON.parse(text) as T) : (undefined as T)
}

export const kpturiApi = {
  assistantContext(deviceId = '') {
    return request<AssistantContext>(`/assistant/context${deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : ''}`)
  },
  // ── KBOX guided setup / admin ───────────────────────────────────────────────
  setupInterpret(body: { text: string; state: SetupState | null; device_id: string; mic_number?: number | null; max_mics?: number; mics?: MicSlot[] }) {
    return request<SetupTurn>('/assistant/setup/interpret', {
      method: 'POST',
      body: JSON.stringify({ ...body, state: body.state ?? undefined }),
    })
  },
  /** Whole voice turn of the setup: transcription + voice recognition + reply audio. */
  setupTurn(audio: Blob, body: { state: SetupState | null; device_id: string; mic_number?: number | null; max_mics: number; mics: MicSlot[] }) {
    const form = new FormData()
    form.append('audio', audio, 'turn.webm')
    if (body.state) form.append('state', JSON.stringify(body.state))
    form.append('device_id', body.device_id)
    if (body.mic_number) form.append('mic_number', String(body.mic_number))
    form.append('max_mics', String(body.max_mics))
    form.append('mics', JSON.stringify(body.mics))
    return request<SetupTurn & { text: string }>('/assistant/setup/turn', { method: 'POST', body: form })
  },
  setupStart(body: { state: SetupState; device_id: string; participants: SetupParticipant[] }) {
    return request<{ session_id: string; title: string; status: string; guest_links: GuestLink[] }>('/assistant/setup/start', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },
  adminChallenge(body: { device_id: string; name?: string; phone?: string }) {
    return request<{ challenge_id: string; admin_name: string; destination: string }>('/assistant/admin/challenge', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },
  adminVerify(body: { challenge_id: string; code: string }) {
    return request<{ token: string; admin_name: string; expires_at: string }>('/assistant/admin/verify', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },
  adminDevice(token: string, body: { device_id: string; name?: string; offline_password?: string }) {
    return request<{ device_name: string; offline_admin: OfflineAdminSecret | null }>('/assistant/admin/device', {
      method: 'PUT',
      headers: { 'X-Kbox-Admin': token },
      body: JSON.stringify(body),
    })
  },
  interpret(body: { text: string; draft: AssistantDraft; history: AssistantMessage[] }) {
    return request<InterpretResponse>('/assistant/interpret', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  },
  /** notifyDevices=false: recorded phone call, the org's devices are not commanded. */
  /** call: recorded phone call — who was called and the phone mic, so the server splits the two voices. */
  assistantStart(draft: AssistantDraft, opts: { notifyDevices?: boolean; call?: { contactName: string; deviceId: string }; sharedMic?: { device_id: string; people: number; names?: string[] } } = {}) {
    return request<AssistantStartResponse>('/assistant/start', {
      method: 'POST',
      body: JSON.stringify({
        draft,
        ...(opts.notifyDevices === undefined ? {} : { notify_devices: opts.notifyDevices }),
        ...(opts.call ? { call_contact_name: opts.call.contactName, call_device_id: opts.call.deviceId } : {}),
        ...(opts.sharedMic ? { shared_mic: opts.sharedMic } : {}),
      }),
    })
  },
  transcribe(blob: Blob) {
    const form = new FormData()
    form.append('audio', blob, 'audio.webm')
    return request<{ text: string }>('/assistant/transcribe', { method: 'POST', body: form })
  },
  assistantTurn(blob: Blob, draft: AssistantDraft, history: AssistantMessage[]) {
    const form = new FormData()
    form.append('audio', blob, 'audio.webm')
    form.append('metadata', JSON.stringify({ text: '', draft, history }))
    return request<AssistantTurnResponse>('/assistant/turn', { method: 'POST', body: form })
  },
  /** Same as assistantTurn but from text already transcribed client-side —
   *  used after a local command check so the same audio isn't transcribed
   *  twice (once for the check, once inside /turn). */
  assistantRespond(text: string, draft: AssistantDraft, history: AssistantMessage[]) {
    return request<AssistantTurnResponse>('/assistant/respond', {
      method: 'POST',
      body: JSON.stringify({ text, draft, history }),
    })
  },
  async speak(text: string): Promise<Blob> {
    const response = await authFetch('/assistant/speak', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return response.blob()
  },
  assistantEnd(sessionId: string) {
    return request<{ session_id: string; status: string; duration_minutes?: number | null; participants?: number | null }>(`/assistant/end/${sessionId}`, {
      method: 'POST',
    })
  },
  /** Polled while a session runs: detects a session ended from the portal. */
  assistantSessionStatus(sessionId: string) {
    return request<{ session_id: string; status: string; last_activity_at?: string | null }>(`/assistant/session/${sessionId}`)
  },
  // ── Multi-mic hub (Rasp Assistant acting as a mic hub) ──────────────────────
  // Reuses the same device-facing endpoints as a standalone capture Pi — each
  // physical mic is registered as its own child device ("{hub}:{mic_id}") and
  // can be linked to a KPTURI user exactly like a standalone Pi.
  registerMic(hubDeviceId: string, micId: string, label: string) {
    return request<{ device_id: string; name: string; parent_device_id: string }>(
      `/devices/${hubDeviceId}/mics/register`,
      { method: 'POST', body: JSON.stringify({ mic_id: micId, label }) },
    )
  },
  /** Same name the portal edits — shows in the portal and session transcripts. */
  renameMic(hubDeviceId: string, micId: string, name: string) {
    return request<{ device_id: string; name: string; parent_device_id: string }>(
      `/devices/${hubDeviceId}/mics/${micId}/name`,
      { method: 'PUT', body: JSON.stringify({ name }) },
    )
  },
  pushMicStatus(deviceId: string, body: MicStatusPush) {
    return request<void>(`/devices/${deviceId}/status`, {
      method: 'PUT',
      body: JSON.stringify(body),
    })
  },
  ingestSegment(metadata: IngestMetadata, audio: Blob) {
    const form = new FormData()
    form.append('audio', audio, `${metadata.segment_id}.webm`)
    form.append(
      'metadata',
      new Blob([JSON.stringify(metadata)], { type: 'application/json' }),
      'metadata.json',
    )
    // Phones send with the user's login (no device API key in the app).
    return request<{ segment_id: string; status: string }>('/mobile/audio/ingest', {
      method: 'POST',
      body: form,
    })
  },
}
