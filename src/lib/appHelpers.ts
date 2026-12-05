import type { AssistantDevice, AssistantDraft, AssistantMessage } from './api'
import type { WakeGrammar } from './localIntents'
import type { Message } from '../components/ConversationPanel'

// Set only on devices acting as a multi-mic hub (several USB mics on one
// machine, each independently linkable to a KPTURI user). Leave unset for a
// regular single-mic totem — the hub is fully opt-in and inert otherwise.
export const HUB_DEVICE_ID = import.meta.env.VITE_KPTURI_HUB_DEVICE_ID || ''
/** This KBOX in the KPTURI device registry (the hub itself, or a single-mic totem). */
export const KBOX_DEVICE_ID = HUB_DEVICE_ID || import.meta.env.VITE_KPTURI_DEVICE_ID || ''

/** On the phone the "KBOX" is the phone itself (its registered device id). */
let phoneDeviceId = ''
export function setPhoneDeviceId(id: string): void {
  phoneDeviceId = id
}
export function kboxDeviceId(): string {
  return KBOX_DEVICE_ID || phoneDeviceId
}
export function phoneId(): string {
  return phoneDeviceId
}
export const DEFAULT_KBOX_NAME = 'KBOX'
/** No audio captured for this long during a meeting → ask to keep or end it. */
export const INACTIVITY_MS = 3 * 60_000
export const INACTIVITY_ANSWER_MS = 30_000

/** Plain ref box ({ current }) — hooks take refs, not values, so async loops never read stale closures. */
export type Ref<T> = { current: T }
export type Timing = { speechStartAt: number; speechEndAt: number }
export type Stage = 'home' | 'conversation' | 'confirm' | 'running'
export type ListenMode = 'idle' | 'wake' | 'command'

export function isLowPerfDevice() {
  if (typeof window === 'undefined') return false
  const ua = navigator.userAgent.toLowerCase()
  const mem = (navigator as any).deviceMemory
  // Raspberry Pi 4 shows up in Chromium as "Linux armv7l" / "aarch64" with low memory.
  const isArmLinux = ua.includes('linux') && (ua.includes('arm') || ua.includes('aarch64'))
  const isLowMemory = typeof mem === 'number' && mem < 4
  return isArmLinux || isLowMemory || navigator.hardwareConcurrency <= 4
}

export const initialDraft: AssistantDraft = {
  title: '',
  organization_id: null,
  organization_name: '',
  tipo: null,
  session_number: null,
  secretary_name: '',
  secretary_cpf: '',
  has_external_guests: false,
  remote_guests: [],
  send_guest_email: true,
}

/** The phone always works in one organization: every new draft starts in it. */
export function applyOrganization(id: string): void {
  initialDraft.organization_id = id
}

export function normalize(text: string) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
}

/** Check whether the buffer contains the wake word or a phonetic variant.
 *  Splits the wake phrase into syllable-like chunks and checks if the buffer
 *  contains enough of them in order. Works with any configured wake phrase. */
export function matchesWakeWord(buffer: string, wakePhrase: string): boolean {
  // Fast exact match
  if (buffer.includes(wakePhrase)) return true

  const stripped = buffer.replace(/\s+/g, '')
  const wake = wakePhrase.replace(/\s+/g, '')
  if (stripped.includes(wake)) return true

  // Split wake word into overlapping trigrams and check how many appear in the tail
  if (wake.length < 4) return false
  const tail = stripped.slice(-(wake.length * 2 + 10))
  const trigrams: string[] = []
  for (let i = 0; i <= wake.length - 3; i++) {
    trigrams.push(wake.substring(i, i + 3))
  }
  let hits = 0
  for (const tri of trigrams) {
    if (tail.includes(tri)) hits++
  }
  // If 40%+ of the wake word trigrams appear in the tail, it's a match
  return hits >= Math.ceil(trigrams.length * 0.4)
}



export const EMPTY_DEVICES: AssistantDevice[] = []
export const EMPTY_WAKE: WakeGrammar = { phrases: [], strong: [], weak: [], words: [] }
/** Minimum (per-word) confidence of a local Vosk result to act on it. */
export const LOCAL_MIN_CONFIDENCE = 0.7
/** Same rule as the "Revisar e iniciar" button in DraftPanel. */
export function canReview(draft: AssistantDraft) {
  return Boolean(draft.title && draft.organization_id && (!draft.has_external_guests || draft.remote_guests.length > 0))
}
export function draftHasContent(draft: AssistantDraft) {
  return Boolean(draft.title || draft.organization_id || draft.secretary_name || draft.remote_guests.length || draft.session_number)
}
export function missingLabels(draft: AssistantDraft, missing: string[]) {
  if (missing.length) return missing
  return [
    !draft.title && 'título',
    !draft.organization_id && 'organização',
    draft.has_external_guests && !draft.remote_guests.length && 'convidados externos',
  ].filter(Boolean) as string[]
}
export type PendingConfirm = { action: 'end' | 'cancel'; expiresAt: number }
export type ChunkResult = { blob: Blob; heardSpeech: boolean; speechStartAt: number; speechEndAt: number }

// Optional on-screen latency line (?voiceDebug=1 or localStorage
// kpturi.voiceDebug=1); the timings always go to the console.
export function voiceDebugEnabled() {
  try {
    return new URLSearchParams(window.location.search).get('voiceDebug') === '1' ||
      window.localStorage.getItem('kpturi.voiceDebug') === '1'
  } catch {
    return false
  }
}
export const WELCOME = 'Olá! Diga a palavra de ativação ou toque no microfone para começar.'

export function toHistory(messages: Message[]): AssistantMessage[] {
  return messages.slice(-10).map((m) => ({ role: m.role, content: m.text }))
}

