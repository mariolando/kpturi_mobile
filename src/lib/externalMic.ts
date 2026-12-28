import type { AudioInput } from '../plugins/kpturiRecorder/definitions'

const HINT_KEY = 'kpturi.hubHintSeen'

export const hubHintText = (channels: number) =>
  `Receptor com ${channels} canais: ative o Hub de microfones para separar cada lapela`

/** Should we nudge the user to turn the hub on for this input? Once per device name. */
export function shouldShowHubHint(input: { inputName: string; channels: number }, hubOn: boolean, seen: ReadonlySet<string>): boolean {
  return !hubOn && input.channels >= 2 && !seen.has(input.inputName)
}

export function loadSeenHints(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(HINT_KEY) ?? '[]')
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [])
  } catch { return new Set() }
}

export function markHintSeen(name: string): void {
  try {
    const seen = loadSeenHints()
    seen.add(name)
    localStorage.setItem(HINT_KEY, JSON.stringify([...seen]))
  } catch { /* private mode */ }
}

/** One line per input in the "Microfones conectados" list. */
export function inputLabel(input: AudioInput): { title: string; detail: string } {
  const title = input.builtin ? 'Microfone do aparelho' : input.name || 'Microfone'
  const detail = [input.builtin ? 'embutido' : 'externo', input.channels > 1 ? `${input.channels} canais` : '1 canal'].join(' · ')
  return { title, detail }
}

export const channelLabel = (channel: number) => `Canal ${channel + 1}`

/** Same list as before? (avoids re-rendering on every poll) */
export function sameInputs(a: AudioInput[], b: AudioInput[]): boolean {
  return a.length === b.length && a.every((x, i) => x.id === b[i].id && x.channels === b[i].channels && x.name === b[i].name)
}

export interface MeterState { level: number; peak: number; peakAt: number }
const PEAK_HOLD_MS = 800

/** Display scaling: voice RMS is small (~0.05-0.25), so amplify like the existing meters (x4) and clamp. */
export const toMeter = (rms: number) => Math.max(0, Math.min(1, rms * 4))

/** Smooth level (fast attack, slow release) with a peak-hold marker. */
export function stepMeter(prev: MeterState | undefined, rms: number, now: number): MeterState {
  const target = toMeter(rms)
  const p = prev ?? { level: 0, peak: 0, peakAt: now }
  const level = target > p.level ? target : p.level + (target - p.level) * 0.3
  const holding = now - p.peakAt < PEAK_HOLD_MS
  return level >= p.peak || !holding
    ? { level, peak: level, peakAt: now }
    : { level, peak: p.peak, peakAt: p.peakAt }
}

/** Applies a 'level' event to the per-channel meters. */
export function applyLevel(meters: MeterState[], channel: number, rms: number, now: number): MeterState[] {
  const next = meters.slice()
  next[channel] = stepMeter(meters[channel], rms, now)
  return next
}

// ---- Several people on one mono receiver ("microfone compartilhado") ----

const COUNT_KEY = 'kpturi.sharedMicCounts'
export const SHARED_MIN = 2
export const SHARED_MAX = 8

/** The external (non-built-in) MONO input worth asking about: only when the hub is off and meetings may use external mics. */
export function sharedMicCandidate(inputs: AudioInput[], hubOn: boolean, preferExternal = true): AudioInput | null {
  if (hubOn || !preferExternal) return null
  return inputs.find((i) => !i.builtin && i.channels <= 1) ?? null
}

function loadCounts(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(COUNT_KEY) ?? '{}')
    return raw && typeof raw === 'object' ? raw : {}
  } catch { return {} }
}

/** Last number of speakers used with this input (default 2). */
export function lastSharedCount(inputName: string): number {
  const n = loadCounts()[inputName]
  return typeof n === 'number' && n >= SHARED_MIN && n <= SHARED_MAX ? n : 2
}

export function saveSharedCount(inputName: string, count: number): void {
  try { localStorage.setItem(COUNT_KEY, JSON.stringify({ ...loadCounts(), [inputName]: count })) } catch { /* private mode */ }
}

export interface SharedMicPayload { device_id: string; people: number; names?: string[] }

/** Body field sent to /assistant/start; null (not shared) when fewer than 2 people. */
export function buildSharedMic(phoneId: string, people: number, names: string[] = []): SharedMicPayload | null {
  if (!Number.isInteger(people) || people < SHARED_MIN) return null
  const count = Math.min(people, SHARED_MAX)
  const trimmed = names.slice(0, count).map((n) => n.trim())
  return {
    device_id: `${phoneId}:ch0`,
    people: count,
    ...(trimmed.some(Boolean) ? { names: trimmed } : {}),
  }
}
