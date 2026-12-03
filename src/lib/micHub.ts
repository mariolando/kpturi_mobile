/**
 * Multi-mic hub: turns this device (a mini-PC/notebook running Chromium,
 * NOT a Raspberry Pi) into a KPTURI capture hub for several USB mics at
 * once, each one registered and linkable as its own independent device —
 * reusing exactly the same User.device_id binding as a standalone capture
 * Pi (see regcam-rasp-audio-capture), just scoped per mic instead of per
 * physical machine.
 *
 * Everything (mic enumeration, automix gain, VAD/segmenting, upload) runs
 * in this single browser tab. Because every mic stream lives in the same
 * JS process, the voice-activated ducking ("automix") needs no network —
 * unlike the standalone-Pi automix (see audio_capture/automix), levels are
 * simply compared in memory across Web Audio AnalyserNodes.
 *
 * Simplifications vs. the native Python capture pipeline (documented, not
 * hidden): VAD here is a simple RMS-energy threshold (webrtcvad is not
 * available in the browser), encoding uses whatever Opus container
 * MediaRecorder produces (typically audio/webm;codecs=opus) instead of a
 * raw Opus/OGG file, and segment onset can clip ~1 pre-roll chunk's worth
 * of audio (mitigated by keeping a small rolling pre-roll buffer).
 */

import { kpturiApi, type IngestMetadata } from './api'
import { segmentOutbox } from './outbox'

// ── Automix tuning (mirrors audio_capture/automix/mixer.py defaults) ────────────

const NOISE_FLOOR_DB = -50
const TICK_MS = 50

// Fixed, non-tunable internals of the noise-floor learning and TDOA
// tie-break — technical enough that exposing them in the settings screen
// would add risk without real benefit. The knobs operators actually need
// (margin, hold time, gate, attack/release, voice sensitivity, TDOA on/off)
// live in `AutomixSettings` below and are editable from the UI.
const NOISE_FLOOR_IDLE_MARGIN_DB = 6 // only adapt when input looks like non-speech
const NOISE_FLOOR_ADAPT_ALPHA = 0.02 // ~a few seconds to settle
const NOISE_FLOOR_MIN_DB = -80
const NOISE_FLOOR_MAX_DB = -20
const TDOA_MAX_LAG_MS = 6 // ~2m of extra travel distance, generous for a meeting room
const TDOA_DECISIVE_MS = 0.3 // ~10cm — below this, treat arrival time as a tie
const TDOA_MIN_CONFIDENCE = 0.3 // normalized cross-correlation peak, 0..1
const TDOA_CHECK_INTERVAL_MS = 200 // cross-correlation is comparatively expensive
const TDOA_WINDOW_SAMPLES = 512

// ── VAD / segmenting ─────────────────────────────────────────────────────────────

const MIN_SPEECH_MS = 300
// A natural pause between sentences is ~0.5–1.2 s. 800 ms cut the same
// sentence into several sub-second files (median 1.1 s in production), which
// hurts transcription/biometrics and multiplies the per-file overhead.
const MAX_SILENCE_MS = 2000
// Short fragments ("o quê? E o", "35 8") lose the sentence context and are
// transcribed badly: while a segment is still shorter than SHORT_SEGMENT_MS a
// longer pause is tolerated, so a short pause joins the next words instead of
// cutting a new file.
const SHORT_SEGMENT_MS = 4000
const SHORT_SEGMENT_SILENCE_MS = 3000
// When another mic takes the floor (someone else started talking) this mic's
// open segment closes much sooner than on real silence — otherwise it kept
// recording the other person's voice for up to MAX_SILENCE_MS (or 30 s while
// the floor flickered), which put everybody's speech under one name.
const HANDOFF_CLOSE_MS = 500
const MAX_SEGMENT_MS = 30_000
const RECORDER_TIMESLICE_MS = 250
const PRE_ROLL_CHUNKS = 2 // ~500ms of pre-roll kept before speech is confirmed
// Speech only needs mono Opus (48 kbps below) — the server downmixes to 16 kHz
// mono anyway. The browser default (stereo, ~130 kbps) made files ~5x bigger.
// 48 kbps mono Opus: a bit more detail for the transcription, still small.
const RECORDER_BITS_PER_SECOND = 48_000
const STATUS_PUSH_INTERVAL_MS = 4000

// ── User-tunable automix settings ────────────────────────────────────────────────
// Adjustable from the settings screen in the UI and persisted on this
// machine (localStorage) — no .env edits or restarts needed.

export type AutomixSettings = {
  /** dB another mic must be louder (above its own noise floor) than the
   *  current one before it's allowed to take over. Higher = fewer
   *  accidental switches, but slower to react to a real speaker change. */
  switchMarginDb: number
  /** Minimum time (ms) a mic keeps the floor before it's allowed to lose it
   *  — absorbs short pauses/breaths without handing off mid-sentence. */
  minHoldMs: number
  /** How much quieter (dB) every non-active mic is made. -40 dB is close to
   *  silent; less negative lets a little of the room still come through. */
  gateDb: number
  /** How fast (seconds) a mic opens back up when it becomes active. Too
   *  fast can click; too slow clips the start of a sentence. */
  attackSeconds: number
  /** How fast (seconds) a mic ducks down when it loses the floor. Slower
   *  than attack on purpose, for a natural fade instead of an abrupt cut. */
  releaseSeconds: number
  /** dB above a mic's own learned room noise that counts as "someone is
   *  speaking here". Lower picks up quieter voices but also more noise. */
  minSpeechExcessDb: number
  /** Confirms close calls by checking which mic the (shared) voice reached
   *  first, instead of trusting raw loudness alone. Recommended on; turn
   *  off only to compare behavior or on very low-power hardware. */
  tdoaEnabled: boolean
}

export const DEFAULT_AUTOMIX_SETTINGS: AutomixSettings = {
  switchMarginDb: 4,
  minHoldMs: 800,
  gateDb: -40,
  attackSeconds: 0.03,
  releaseSeconds: 0.15,
  minSpeechExcessDb: 6,
  tdoaEnabled: true,
}

const SETTINGS_KEY = 'kpturi.hubAutomixSettings'

function loadSettings(): AutomixSettings {
  try {
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') as Partial<AutomixSettings>
    return { ...DEFAULT_AUTOMIX_SETTINGS, ...stored }
  } catch {
    return { ...DEFAULT_AUTOMIX_SETTINGS }
  }
}

export type HubMicState = {
  micId: string
  deviceId: string // "{hubDeviceId}:{micId}" — the KPTURI device_id for this mic
  label: string
  level: number // 0..1, smoothed raw input level (pre-gain), for UI meters
  outputLevel: number // 0..1, level after the automix gain is applied
  gain: number // 0..1 linear gain currently applied by the automix
  gainDb: number // same gain in dB (0 = open, GATE_DB = ducked)
  active: boolean // true if this mic currently "has the floor" (automix winner)
  capturing: boolean // input above the noise floor (mic is picking up sound)
  speaking: boolean // a segment is being recorded for upload right now
}

const METER_FLOOR_DB = -60
const meterFromDb = (db: number) => Math.max(0, Math.min(1, (db - METER_FLOOR_DB) / -METER_FLOOR_DB))

type Listener = (mics: HubMicState[]) => void

/** Runs `fn` over `items` with at most `concurrency` in flight at once —
 *  keeps things fast with many mics (tens to hundreds) without opening every
 *  device/HTTP request at the exact same instant. */
async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  async function worker() {
    while (next < items.length) {
      const index = next
      next += 1
      results[index] = await fn(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker))
  return results
}

/** Linux/PulseAudio exposes output "monitor" sources as audioinput devices —
 *  they are speaker taps, not real mics, and must never be registered. */
function isRealInput(device: MediaDeviceInfo): boolean {
  if (device.kind !== 'audioinput') return false
  // Chromium also lists "default"/"communications" aliases of a real device —
  // opening them would capture the same physical mic twice.
  if (device.deviceId === 'default' || device.deviceId === 'communications') return false
  return !/^\s*monitor\b/i.test(device.label)
}

/** Real inputs with one entry per browser deviceId. Some browsers/OS setups
 *  (e.g. two identical USB mics on Firefox/Linux) list several entries that
 *  share a deviceId — the browser can only ever open one of them, and
 *  treating them as separate mics made renames/errors bleed across cards. */
function uniqueInputs(devices: MediaDeviceInfo[]): { inputs: MediaDeviceInfo[]; hidden: MediaDeviceInfo[] } {
  const seen = new Set<string>()
  const inputs: MediaDeviceInfo[] = []
  const hidden: MediaDeviceInfo[] = []
  for (const d of devices.filter(isRealInput)) {
    if (seen.has(d.deviceId)) hidden.push(d)
    else {
      seen.add(d.deviceId)
      inputs.push(d)
    }
  }
  return { inputs, hidden }
}

/** Name fragment (case-insensitive) of the mic reserved for the assistant
 *  (wake word + spoken commands). Empty = the system default input. */
export const ASSISTANT_MIC_HINT = (import.meta.env.VITE_KPTURI_ASSISTANT_MIC ?? '').trim().toLowerCase()

/** Role of each physical input on the hub, chosen by the operator in the UI:
 *  exactly one "command" mic (assistant wake word/commands, never recorded),
 *  "record" mics capture the session, "off" mics are ignored entirely. */
export type MicRole = 'command' | 'record' | 'off'

export type HubInput = {
  micId: string
  /** Physical device name reported by the OS/browser. */
  label: string
  /** Friendly name (set on the hub or in the portal); falls back to label.
   *  This is what shows in the portal and in session transcripts. */
  name: string
  role: MicRole
  /** Set when the browser failed to open this mic, or handed back a
   *  different physical device than requested (Firefox: one mic at a time). */
  error?: string
}

const ROLES_KEY = 'kpturi.hubMicRoles'
type StoredRoles = { command?: string; off?: string[] }

function loadRoles(): StoredRoles {
  try {
    return JSON.parse(localStorage.getItem(ROLES_KEY) || '{}') as StoredRoles
  } catch {
    return {}
  }
}

/** Resolves the physical mic used for assistant activation/commands. It is
 *  never recorded nor registered as a hub capture mic. Priority: choice made
 *  in the UI → VITE_KPTURI_ASSISTANT_MIC → system default input. Needs mic
 *  permission already granted (labels are blank otherwise). */
export async function resolveCommandMic(hint = ASSISTANT_MIC_HINT): Promise<MediaDeviceInfo | null> {
  const devices = await navigator.mediaDevices.enumerateDevices()
  const real = uniqueInputs(devices).inputs
  const chosen = loadRoles().command
  if (chosen) {
    const ids = buildMicIds(real)
    const mic = real.find((d) => ids.get(d.deviceId) === chosen)
    if (mic) return mic
  }
  if (hint) {
    const mic = real.find((d) => d.label.toLowerCase().includes(hint))
    if (mic) return mic
  }
  // Chromium: the "default" alias shares its groupId with the physical device.
  // Firefox has no alias but lists the default input first.
  const alias = devices.find((d) => d.kind === 'audioinput' && d.deviceId === 'default')
  if (alias) return real.find((d) => d.groupId === alias.groupId) ?? real[0] ?? null
  return real[0] ?? null
}

function hashLabel(label: string): string {
  let hash = 5381
  for (let i = 0; i < label.length; i += 1) {
    hash = ((hash << 5) + hash + label.charCodeAt(i)) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/** Deterministic, persistent id derived from the USB mic's label (stable
 *  across reboots on the same hardware/browser). Duplicate labels (two
 *  identical mic models) are disambiguated by enumeration order. */
function buildMicIds(devices: MediaDeviceInfo[]): Map<string, string> {
  const counts = new Map<string, number>()
  const ids = new Map<string, string>()
  for (const d of devices) {
    const label = d.label || 'mic desconhecido'
    const base = `mic-${hashLabel(label)}`
    const seen = counts.get(base) ?? 0
    counts.set(base, seen + 1)
    ids.set(d.deviceId, seen === 0 ? base : `${base}-${seen + 1}`)
  }
  return ids
}

/** Average energy in the human voice band (300–3400 Hz), in dBFS. Ignores
 *  energy outside that band (hum, rumble, HVAC) so the "who's loudest" race
 *  is decided by actual speech, not by whichever mic picks up more noise. */
function voiceBandDb(analyser: AnalyserNode, freqBuffer: Float32Array<ArrayBuffer>, sampleRate: number): number {
  analyser.getFloatFrequencyData(freqBuffer)
  const binHz = sampleRate / analyser.fftSize
  const loBin = Math.max(1, Math.floor(300 / binHz))
  const hiBin = Math.min(freqBuffer.length - 1, Math.ceil(3400 / binHz))
  let powerSum = 0
  let count = 0
  for (let i = loBin; i <= hiBin; i += 1) {
    const db = freqBuffer[i]
    if (!Number.isFinite(db)) continue
    powerSum += 10 ** (db / 10)
    count += 1
  }
  if (!count || powerSum <= 0) return -90
  return Math.max(-90, 10 * Math.log10(powerSum / count))
}

/** Normalized cross-correlation between two same-instant time-domain
 *  buffers (same AudioContext clock), searching lags in [-maxLag, +maxLag]
 *  samples. A positive `lag` means `b` is `lag` samples delayed relative to
 *  `a` — i.e. the (shared) sound reached `a` first. `confidence` is the
 *  correlation peak normalized to 0..1; low values mean the two channels
 *  likely aren't hearing the same sound event right now (different
 *  speakers), so the result shouldn't be trusted. */
function crossCorrelateLag(a: Float32Array, b: Float32Array, maxLag: number): { lag: number; confidence: number } {
  const n = a.length
  const window = Math.min(n - maxLag * 2, TDOA_WINDOW_SAMPLES)
  if (window <= 0) return { lag: 0, confidence: 0 }
  const start = Math.floor((n - window) / 2)
  let energyA = 0
  for (let i = 0; i < window; i += 1) energyA += a[start + i] ** 2

  let bestLag = 0
  let bestCorr = -Infinity
  let bestEnergyB = 0
  for (let lag = -maxLag; lag <= maxLag; lag += 1) {
    let corr = 0
    let energyB = 0
    for (let i = 0; i < window; i += 1) {
      const bi = start + i + lag
      const bv = b[bi] ?? 0
      corr += a[start + i] * bv
      energyB += bv * bv
    }
    if (corr > bestCorr) {
      bestCorr = corr
      bestLag = lag
      bestEnergyB = energyB
    }
  }
  const denom = Math.sqrt(energyA * bestEnergyB)
  return { lag: bestLag, confidence: denom > 0 ? bestCorr / denom : 0 }
}

interface Channel {
  micId: string
  deviceId: string
  label: string
  stream: MediaStream
  source: MediaStreamAudioSourceNode
  analyser: AnalyserNode
  freqBuffer: Float32Array<ArrayBuffer>
  timeBuffer: Float32Array<ArrayBuffer>
  noiseFloorDb: number
  gain: GainNode
  dest: MediaStreamAudioDestinationNode
  recorder: MediaRecorder | null
  headerChunk: Blob | null
  preRoll: Blob[]
  segmentChunks: Blob[]
  speaking: boolean
  segmentStartedAt: number | null
  silenceSince: number | null
  lastLevelForUi: number
  lastOutputForUi: number
  levelDb: number
  currentGain: number
  lastStatusPushAt: number
}

export class MicHub {
  private audioCtx: AudioContext | null = null
  private channels = new Map<string, Channel>()
  private activeMicId: string | null = null
  private activeSince = 0
  private tickTimer: number | null = null
  private tickCount = 0
  private monitorLock: Promise<void> = Promise.resolve()
  private listeners = new Set<Listener>()
  private running = false
  private sessionId = ''
  private sessionStatus: 'draft' | 'active' | 'ended' = 'draft'
  private readonly hubDeviceId: string
  private knownMics = new Map<string, { deviceId: string; label: string }>()
  private keepAliveTimer: number | null = null
  private lastKeepAliveAt = 0
  private commandMic: MediaDeviceInfo | null = null
  private inputs: HubInput[] = []
  private lastTdoaCheckAt = 0
  private openErrors = new Map<string, string>()
  private micNames = new Map<string, string>()
  private hiddenDuplicates: string[] = []

  /** Labels of mics the browser listed but can't open separately (same
   *  deviceId as another one) — shown as a warning in the UI. */
  getHiddenDuplicates(): string[] {
    return this.hiddenDuplicates
  }

  /** Rename a recording mic; stored on the server (same name as in the
   *  portal), so it identifies the mic in sessions and transcripts. */
  async renameMic(micId: string, name: string): Promise<void> {
    const saved = await kpturiApi.renameMic(this.hubDeviceId, micId, name.trim())
    this.micNames.set(micId, saved.name)
    const channel = this.channels.get(micId)
    if (channel) channel.label = saved.name
    this.emit()
  }
  private settings: AutomixSettings = loadSettings()

  /** True while a session is running and the recording mics are open. */
  isCapturing(): boolean {
    return this.sessionStatus === 'active'
  }
  private settingsListeners = new Set<(settings: AutomixSettings) => void>()

  getSettings(): AutomixSettings {
    return { ...this.settings }
  }

  /** Applied immediately (no restart needed) and persisted on this machine. */
  updateSettings(patch: Partial<AutomixSettings>): void {
    this.settings = { ...this.settings, ...patch }
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings))
    for (const listener of this.settingsListeners) listener(this.settings)
  }

  resetSettings(): void {
    this.settings = { ...DEFAULT_AUTOMIX_SETTINGS }
    localStorage.removeItem(SETTINGS_KEY)
    for (const listener of this.settingsListeners) listener(this.settings)
  }

  onSettingsChange(listener: (settings: AutomixSettings) => void): () => void {
    this.settingsListeners.add(listener)
    return () => this.settingsListeners.delete(listener)
  }
  private commandListeners = new Set<(mic: { deviceId: string; label: string } | null) => void>()

  /** The mic reserved for assistant commands (excluded from capture). */
  getCommandMic(): { deviceId: string; label: string } | null {
    return this.commandMic ? { deviceId: this.commandMic.deviceId, label: this.commandMic.label } : null
  }

  /** Every physical input with its current role (for the role picker UI). */
  getInputs(): HubInput[] {
    return this.inputs.map((i) => {
      const error = this.openErrors.get(i.micId)
      const name = this.micNames.get(i.micId) || i.label
      return { ...i, name, ...(error ? { error } : {}) }
    })
  }

  /** Notified whenever the command mic changes (the assistant re-pins to it). */
  onCommandMicChange(listener: (mic: { deviceId: string; label: string } | null) => void): () => void {
    this.commandListeners.add(listener)
    return () => this.commandListeners.delete(listener)
  }

  /** Change a mic's role from the UI; persisted on this machine. Choosing a
   *  new command mic turns the previous one back into a recording mic. */
  async setRole(micId: string, role: MicRole): Promise<void> {
    const roles = loadRoles()
    const off = new Set(roles.off ?? [])
    if (role === 'command') {
      roles.command = micId
      off.delete(micId)
    } else {
      if (roles.command === micId || this.inputs.find((i) => i.micId === micId)?.role === 'command') return
      if (role === 'off') off.add(micId)
      else off.delete(micId)
    }
    roles.off = [...off]
    localStorage.setItem(ROLES_KEY, JSON.stringify(roles))
    await this.syncMics()
    // Recording mics are only open during a session; outside one, just
    // refresh the role list in the UI.
    if (this.sessionStatus === 'active') await this.monitor()
    else this.emit()
  }

  /** Inputs that should be recorded (role "record"). IDs are built over the
   *  full list so duplicate-label suffixes stay stable whatever the roles. */
  private async captureInputs(): Promise<{ mics: MediaDeviceInfo[]; ids: Map<string, string> }> {
    const previous = this.commandMic?.deviceId
    this.commandMic = await resolveCommandMic().catch(() => null)
    const devices = await navigator.mediaDevices.enumerateDevices()
    const { inputs: all, hidden } = uniqueInputs(devices)
    this.hiddenDuplicates = hidden.map((d) => d.label || 'Microfone sem nome')
    const ids = buildMicIds(all)
    const off = new Set(loadRoles().off ?? [])
    this.inputs = all.map((d) => {
      const micId = ids.get(d.deviceId)!
      const role: MicRole = d.deviceId === this.commandMic?.deviceId ? 'command' : off.has(micId) ? 'off' : 'record'
      return { micId, label: d.label || micId, name: this.micNames.get(micId) || d.label || micId, role }
    })
    if (this.commandMic?.deviceId !== previous) {
      const mic = this.getCommandMic()
      for (const listener of this.commandListeners) listener(mic)
    }
    const recording = new Set(this.inputs.filter((i) => i.role === 'record').map((i) => i.micId))
    const mics = all.filter((d) => recording.has(ids.get(d.deviceId)!))
    return { mics, ids }
  }

  constructor(hubDeviceId: string) {
    this.hubDeviceId = hubDeviceId
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Current per-mic meter snapshot (for components mounting mid-stream). */
  getStates(): HubMicState[] {
    return Array.from(this.channels.values()).map((c) => ({
      micId: c.micId,
      deviceId: c.deviceId,
      label: c.label,
      level: c.lastLevelForUi,
      outputLevel: c.lastOutputForUi,
      gain: c.currentGain,
      gainDb: c.currentGain > 0 ? 20 * Math.log10(c.currentGain) : this.settings.gateDb,
      active: c.micId === this.activeMicId,
      capturing: c.levelDb - c.noiseFloorDb >= this.settings.minSpeechExcessDb,
      speaking: c.speaking,
    }))
  }

  private emit() {
    const states = this.getStates()
    for (const listener of this.listeners) listener(states)
  }

  /** Browsers keep an AudioContext suspended until a user gesture; meters
   *  stay flat until this is called from one. */
  resume() {
    if (this.audioCtx?.state === 'suspended') void this.audioCtx.resume().catch(() => {})
  }

  /** Enumerate currently connected USB mics and register any new ones with
   *  the backend as independent, linkable devices. Does not start capture. */
  async syncMics(): Promise<HubMicState[]> {
    // Device labels are blank until permission has been granted at least once.
    const probe = await navigator.mediaDevices.getUserMedia({ audio: true })
    probe.getTracks().forEach((t) => t.stop())

    const { mics, ids } = await this.captureInputs()
    this.ensureKeepAlive()
    // Only recording mics are kept alive; command/off mics stop reporting.
    this.knownMics.clear()

    // Registers in parallel (bounded) — with dozens/hundreds of mics, doing
    // this one request at a time would take far too long to be usable.
    const result = await mapWithConcurrency(mics, 8, async (mic) => {
      const micId = ids.get(mic.deviceId)!
      const label = mic.label || micId
      const deviceId = `${this.hubDeviceId}:${micId}`
      this.knownMics.set(micId, { deviceId, label })
      try {
        // The server keeps the friendly name (set here or in the portal).
        const registered = await kpturiApi.registerMic(this.hubDeviceId, micId, label)
        if (registered.name) this.micNames.set(micId, registered.name)
        await this.pushStatusFor(deviceId, false)
      } catch (error) {
        console.error('[MicHub] failed to register mic', micId, error)
      }
      return {
        micId,
        deviceId: `${this.hubDeviceId}:${micId}`,
        label,
        level: 0,
        outputLevel: 0,
        gain: 1,
        gainDb: 0,
        active: false,
        capturing: false,
        speaking: false,
      }
    })
    this.emit() // refresh the UI with the names/roles just synced
    return result
  }

  /** Open every connected mic and run the automix loop for live metering
   *  only (no recording/upload). Safe to call repeatedly: opens newly
   *  plugged mics and closes unplugged ones. */
  monitor(): Promise<void> {
    // Serialize: concurrent calls (periodic sync + session start) would
    // otherwise both see a mic as missing and open it twice.
    this.monitorLock = this.monitorLock.then(() => this.doMonitor(), () => this.doMonitor())
    return this.monitorLock
  }

  private async doMonitor(): Promise<void> {
    this.audioCtx ??= new AudioContext()
    this.resume()

    const { mics, ids } = await this.captureInputs()
    const present = new Set(mics.map((m) => ids.get(m.deviceId)!))

    for (const [micId, channel] of this.channels) {
      if (present.has(micId)) continue
      this.flushSegment(channel)
      this.closeChannel(channel)
      void this.pushStatus(channel, true)
      this.channels.delete(micId)
      if (this.activeMicId === micId) this.activeMicId = null
    }

    // Opening the audio devices themselves (no network) tolerates more
    // concurrency than the HTTP registration calls.
    await mapWithConcurrency(
      mics.filter((m) => !this.channels.has(ids.get(m.deviceId)!)),
      16,
      async (mic) => {
        const micId = ids.get(mic.deviceId)!
        try {
          await this.openChannel(mic, micId)
        } catch (error) {
          console.error('[MicHub] failed to open mic', mic.label, error)
          const name = error instanceof DOMException ? error.name : ''
          this.openErrors.set(
            micId,
            name === 'NotReadableError'
              ? 'O navegador não conseguiu abrir este microfone junto com os outros. No Firefox só funciona 1 microfone por vez — use o Chromium/Chrome no hub.'
              : 'Não foi possível abrir este microfone. Verifique a conexão e a permissão do navegador.',
          )
        }
      },
    )

    if (!this.running) {
      this.running = true
      this.tickTimer = window.setInterval(() => this.tick(), TICK_MS)
    }
    this.emit()
  }

  // ── KBOX setup: which mic did a participant say their name on? ──────────────
  private history: { t: number; excess: Map<string, number> }[] = []
  private lastVoiceWall = 0

  private recordHistory(now: number, excess: Map<string, number>) {
    this.history.push({ t: now, excess: new Map(excess) })
    while (this.history.length && now - this.history[0].t > 20_000) this.history.shift()
    for (const db of excess.values()) {
      if (db >= this.settings.minSpeechExcessDb) {
        this.lastVoiceWall = Date.now()
        break
      }
    }
  }

  /** Opens the recording mics for level metering only (no recording), so the
   *  participants can identify themselves before the session starts. */
  async beginIdentification(): Promise<void> {
    if (this.sessionStatus === 'active') return
    this.history = []
    await this.monitor()
  }

  /** Closes the mics opened by beginIdentification (no-op during a session). */
  endIdentification(): void {
    if (this.sessionStatus === 'active') return
    for (const channel of this.channels.values()) this.closeChannel(channel)
    this.channels.clear()
    this.activeMicId = null
    this.running = false
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer)
      this.tickTimer = null
    }
    this.history = []
    this.emit()
  }

  /** Mic with the strongest voice (above its own noise floor) between two
   *  performance.now() instants — the one the person spoke into. */
  loudestBetween(t0: number, t1: number): string | null {
    const peak = new Map<string, number>()
    for (const h of this.history) {
      if (h.t < t0 - 300 || h.t > t1 + 300) continue
      for (const [micId, db] of h.excess) peak.set(micId, Math.max(peak.get(micId) ?? -Infinity, db))
    }
    let best: string | null = null
    let bestDb = this.settings.minSpeechExcessDb
    for (const [micId, db] of peak) {
      if (db >= bestDb) {
        best = micId
        bestDb = db
      }
    }
    return best
  }

  /** Date.now() of the last voice picked up by any recording mic (0 = none). */
  lastVoiceAt(): number {
    return this.lastVoiceWall
  }

  /** Open the recording mics and start recording/uploading segments for the
   *  session. Outside a session only the command mic is in use, so the
   *  recording mics stay closed (also avoids browser mic-count limits). */
  async start(sessionId: string): Promise<void> {
    this.sessionId = sessionId
    this.sessionStatus = 'active'
    await this.monitor()
    for (const channel of this.channels.values()) {
      if (!channel.recorder) this.startRecorder(channel)
    }
  }

  /** End the session: flush pending segments, stop recording and close the
   *  recording mics (status keep-alive keeps them "online" in the portal). */
  async stop(): Promise<void> {
    this.sessionStatus = 'ended'
    for (const channel of this.channels.values()) {
      this.flushSegment(channel)
      void this.pushStatus(channel, true)
      this.closeChannel(channel)
    }
    this.channels.clear()
    this.activeMicId = null
    this.openErrors.clear()
    this.running = false
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer)
      this.tickTimer = null
    }
    this.emit()
  }

  /** Full teardown (component unmount). */
  async dispose(): Promise<void> {
    await this.stop()
    this.running = false
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer)
      this.tickTimer = null
    }
    if (this.keepAliveTimer !== null) {
      window.clearInterval(this.keepAliveTimer)
      this.keepAliveTimer = null
    }
    for (const channel of this.channels.values()) this.closeChannel(channel)
    this.channels.clear()
    this.activeMicId = null
    if (this.audioCtx) {
      await this.audioCtx.close().catch(() => {})
      this.audioCtx = null
    }
    this.emit()
  }

  private stopRecorder(channel: Channel) {
    if (channel.recorder && channel.recorder.state !== 'inactive') channel.recorder.stop()
    channel.recorder = null
    channel.preRoll = []
  }

  private closeChannel(channel: Channel) {
    this.stopRecorder(channel)
    channel.stream.getTracks().forEach((t) => t.stop())
    channel.source.disconnect()
  }

  private async openChannel(mic: MediaDeviceInfo, micId: string): Promise<void> {
    if (!this.audioCtx) return
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: { exact: mic.deviceId },
        // The browser's auto gain control levels every mic to the same
        // loudness — a far mic gets boosted until it looks as loud as the
        // near one, which defeats the "who is closest" comparison (meters
        // moving together on every mic). Noise suppression/echo cancel
        // also distort the level and the TDOA timing, so all are off.
        autoGainControl: false,
        noiseSuppression: false,
        echoCancellation: false,
      },
    })
    const actual = stream.getAudioTracks()[0]?.getSettings().deviceId
    const duplicate = actual
      ? Array.from(this.channels.values()).find((c) => c.stream.getAudioTracks()[0]?.getSettings().deviceId === actual)
      : undefined
    if ((actual && actual !== mic.deviceId) || duplicate) {
      // The browser silently handed back another (already open) device —
      // both "channels" would be the same physical mic.
      stream.getTracks().forEach((t) => t.stop())
      this.openErrors.set(
        micId,
        'O navegador entregou outro microfone no lugar deste. No Firefox só funciona 1 microfone por vez — use o Chromium/Chrome no hub.',
      )
      return
    }
    this.openErrors.delete(micId)
    const source = this.audioCtx.createMediaStreamSource(stream)
    const analyser = this.audioCtx.createAnalyser()
    // 2048 gives ~23 Hz frequency bins (enough resolution for the voice
    // band) and a ~43 ms time-domain window, wide enough for the TDOA lag
    // range below. minDecibels/maxDecibels keep frequency readings on the
    // same dBFS-like scale used throughout (0 = full scale, more negative =
    // quieter), matching the thresholds tuned for that scale.
    analyser.fftSize = 2048
    analyser.minDecibels = -100
    analyser.maxDecibels = 0
    analyser.smoothingTimeConstant = 0
    const gain = this.audioCtx.createGain()
    gain.gain.value = 1
    const dest = this.audioCtx.createMediaStreamDestination()
    // Record mono: the mic is mono, a stereo track just duplicates it.
    dest.channelCount = 1
    dest.channelCountMode = 'explicit'
    dest.channelInterpretation = 'speakers'

    source.connect(analyser)
    source.connect(gain)
    gain.connect(dest)

    const channel: Channel = {
      micId,
      deviceId: `${this.hubDeviceId}:${micId}`,
      label: this.micNames.get(micId) || mic.label || micId,
      stream,
      source,
      analyser,
      freqBuffer: new Float32Array(analyser.frequencyBinCount),
      timeBuffer: new Float32Array(analyser.fftSize),
      noiseFloorDb: NOISE_FLOOR_DB,
      gain,
      dest,
      recorder: null,
      headerChunk: null,
      preRoll: [],
      segmentChunks: [],
      speaking: false,
      segmentStartedAt: null,
      silenceSince: null,
      lastLevelForUi: 0,
      lastOutputForUi: 0,
      levelDb: -90,
      currentGain: 1,
      lastStatusPushAt: 0,
    }
    this.channels.set(micId, channel)
    if (this.sessionStatus === 'active') this.startRecorder(channel)
  }

  private startRecorder(channel: Channel) {
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : 'audio/webm'
    const recorder = new MediaRecorder(channel.dest.stream, {
      mimeType,
      audioBitsPerSecond: RECORDER_BITS_PER_SECOND,
    })
    channel.headerChunk = null
    recorder.ondataavailable = (event) => {
      if (!event.data.size || channel.recorder !== recorder) return
      // Only the first chunk carries the WebM/EBML header — keep it so every
      // segment can be prefixed with it and stay decodable on the server.
      channel.headerChunk ??= event.data
      if (channel.speaking) {
        channel.segmentChunks.push(event.data)
      } else {
        channel.preRoll.push(event.data)
        if (channel.preRoll.length > PRE_ROLL_CHUNKS) channel.preRoll.shift()
      }
    }
    recorder.start(RECORDER_TIMESLICE_MS)
    channel.recorder = recorder
  }

  /** Nudges a channel's learned noise floor towards its current level, but
   *  only while that level looks like background noise (close to the floor
   *  already) — a loud voice must never drag the floor up with it, while a
   *  genuinely louder room (e.g. AC turning on) is still tracked over time. */
  private updateNoiseFloor(channel: Channel, db: number) {
    if (db < channel.noiseFloorDb + NOISE_FLOOR_IDLE_MARGIN_DB) {
      channel.noiseFloorDb += (db - channel.noiseFloorDb) * NOISE_FLOOR_ADAPT_ALPHA
      channel.noiseFloorDb = Math.min(NOISE_FLOOR_MAX_DB, Math.max(NOISE_FLOOR_MIN_DB, channel.noiseFloorDb))
    }
  }

  private tick() {
    if (!this.audioCtx || !this.running) return
    const now = performance.now()
    const sampleRate = this.audioCtx.sampleRate
    const levels = new Map<string, number>()
    const excess = new Map<string, number>()
    for (const channel of this.channels.values()) {
      const db = voiceBandDb(channel.analyser, channel.freqBuffer, sampleRate)
      // Captured every tick (cheap) so it's ready for decideActive's TDOA
      // tie-break without an extra pass over every channel.
      channel.analyser.getFloatTimeDomainData(channel.timeBuffer)
      this.updateNoiseFloor(channel, db)
      levels.set(channel.micId, db)
      excess.set(channel.micId, db - channel.noiseFloorDb)
    }

    this.decideActive(now, excess)
    this.recordHistory(now, excess)
    const activeExcess = this.activeMicId ? (excess.get(this.activeMicId) ?? -90) : -90
    const someoneElseTalking = activeExcess >= this.settings.minSpeechExcessDb

    for (const channel of this.channels.values()) {
      const db = levels.get(channel.micId) ?? -90
      const isActive = channel.micId === this.activeMicId
      // The recorded audio is NOT ducked any more: switching the gain between
      // 0 dB and the gate (-40 dB) every time the floor moved made recordings
      // pump up and down all the time. The automix decision now only drives
      // which mic opens/closes segments (see updateVad); duplicates that still
      // slip through are removed server-side (cross-talk + word dedup).
      if (channel.currentGain !== 1) {
        channel.gain.gain.setTargetAtTime(1, this.audioCtx.currentTime, this.settings.attackSeconds)
        channel.currentGain = 1
      }
      channel.levelDb = db
      const outDb = db + 20 * Math.log10(Math.max(channel.currentGain, 1e-6))
      // Fast rise, slow fall so short peaks stay visible on the meter.
      channel.lastLevelForUi = Math.max(meterFromDb(db), channel.lastLevelForUi * 0.85)
      channel.lastOutputForUi = Math.max(meterFromDb(outDb), channel.lastOutputForUi * 0.85)
      const excessDb = excess.get(channel.micId) ?? -90
      if (channel.recorder) this.updateVad(channel, excessDb, isActive, !isActive && someoneElseTalking, now)
      void this.pushStatus(channel, false, now)
    }
    this.tickCount += 1
    if (this.tickCount % 2 === 0) this.emit() // ~10 fps is plenty for meters
  }

  /** Picks which mic currently "has the floor". Ranks by loudness above each
   *  mic's own learned noise floor (fair across mics with different gain or
   *  ambient noise), then — only when that ranking is a close call —
   *  confirms with time-of-arrival between the two signals, since a shared
   *  voice always reaches its closest mic first regardless of mic gain. */
  private decideActive(now: number, excess: Map<string, number>) {
    const { minSpeechExcessDb, minHoldMs, switchMarginDb, tdoaEnabled } = this.settings
    const eligible = Array.from(excess.entries()).filter(([, db]) => db >= minSpeechExcessDb)
    if (!eligible.length) return
    eligible.sort((a, b) => b[1] - a[1])
    const [topId, topExcess] = eligible[0]

    if (this.activeMicId === null) {
      this.setActive(topId, now)
      return
    }
    if (topId === this.activeMicId) return
    if (now - this.activeSince < minHoldMs) return

    const current = eligible.find(([id]) => id === this.activeMicId)
    if (!current) {
      this.setActive(topId, now)
      return
    }
    if (topExcess < current[1] + switchMarginDb) return

    if (
      tdoaEnabled &&
      topExcess - current[1] < switchMarginDb * 2 &&
      now - this.lastTdoaCheckAt >= TDOA_CHECK_INTERVAL_MS
    ) {
      this.lastTdoaCheckAt = now
      // If arrival time says the current mic is still the true source,
      // trust it over the raw loudness comparison and keep it active.
      if (this.tryTdoaTiebreak(topId, current[0]) === current[0]) return
    }

    this.setActive(topId, now)
  }

  /** Time-of-arrival tie-break between two hub mics (same AudioContext
   *  clock only — not meaningful across separate Raspberry Pis). Returns
   *  whichever mic the shared sound reached first, or `null` when the
   *  cross-correlation isn't confident enough (e.g. they're picking up
   *  different sources rather than the same bleeding voice). */
  private tryTdoaTiebreak(idA: string, idB: string): string | null {
    if (!this.audioCtx) return null
    const a = this.channels.get(idA)
    const b = this.channels.get(idB)
    if (!a || !b) return null
    const maxLag = Math.round((TDOA_MAX_LAG_MS / 1000) * this.audioCtx.sampleRate)
    const decisiveLag = Math.round((TDOA_DECISIVE_MS / 1000) * this.audioCtx.sampleRate)
    const { lag, confidence } = crossCorrelateLag(a.timeBuffer, b.timeBuffer, maxLag)
    if (confidence < TDOA_MIN_CONFIDENCE) return null
    if (lag > decisiveLag) return idA
    if (lag < -decisiveLag) return idB
    return null
  }

  private setActive(micId: string, now: number) {
    this.activeMicId = micId
    this.activeSince = now
  }

  /** Only the mic currently "holding the floor" accumulates/uploads
   *  segments — mics being ducked never produce a segment, so the same
   *  voice is never transcribed twice. */
  private updateVad(channel: Channel, excessDb: number, isActive: boolean, floorTaken: boolean, now: number) {
    const isSpeechLevel = excessDb >= this.settings.minSpeechExcessDb && isActive

    if (!channel.speaking) {
      if (isSpeechLevel) {
        channel.speaking = true
        channel.segmentStartedAt = now
        channel.silenceSince = null
        channel.segmentChunks = [...channel.preRoll]
      }
      return
    }

    // Currently speaking.
    if (isSpeechLevel) {
      channel.silenceSince = null
    } else {
      channel.silenceSince ??= now
    }

    const elapsed = now - (channel.segmentStartedAt ?? now)
    const silenceElapsed = channel.silenceSince ? now - channel.silenceSince : 0
    // Losing the floor for a moment (automix flicker on a cough or a short
    // interjection from another mic) used to close the segment immediately,
    // chopping one speech into many files. It now counts as silence: the
    // segment only closes if the floor stays lost for MAX_SILENCE_MS — or for
    // HANDOFF_CLOSE_MS when another mic really took over (someone else is
    // talking), so this mic doesn't keep recording that other voice.
    const closeAfter = floorTaken ? HANDOFF_CLOSE_MS : elapsed < SHORT_SEGMENT_MS ? SHORT_SEGMENT_SILENCE_MS : MAX_SILENCE_MS
    if (silenceElapsed >= closeAfter || elapsed >= MAX_SEGMENT_MS) {
      this.flushSegment(channel)
    }
  }

  private flushSegment(channel: Channel) {
    if (!channel.speaking) return
    const startedAt = channel.segmentStartedAt ?? performance.now()
    const durationMs = performance.now() - startedAt
    const chunks = channel.segmentChunks
    channel.speaking = false
    channel.segmentStartedAt = null
    channel.silenceSince = null
    channel.segmentChunks = []

    if (durationMs < MIN_SPEECH_MS || !chunks.length) return
    const header = channel.headerChunk
    const parts = header && chunks[0] !== header ? [header, ...chunks] : chunks
    const blob = new Blob(parts, { type: chunks[0]?.type || 'audio/webm' })
    const track = channel.stream.getAudioTracks()[0]
    const settings = track?.getSettings()
    const metadata: IngestMetadata = {
      segment_id: crypto.randomUUID(),
      device_id: channel.deviceId,
      session_id: this.sessionId,
      started_at: new Date(Date.now() - durationMs).toISOString(),
      duration_seconds: durationMs / 1000,
      sample_rate: settings?.sampleRate ?? this.audioCtx?.sampleRate ?? 48000,
      channels: settings?.channelCount ?? 1,
      pcm_size_bytes: blob.size,
      clock_synced: true,
      clock_offset_ms: 0,
    }
    // Persisted first, then uploaded with retries (survives network loss and reloads).
    void segmentOutbox.enqueue(metadata, blob)
  }

  private async pushStatus(channel: Channel, force: boolean, now = performance.now()) {
    if (!force && now - channel.lastStatusPushAt < STATUS_PUSH_INTERVAL_MS) return
    channel.lastStatusPushAt = now
    await this.pushStatusFor(channel.deviceId, channel.speaking)
  }

  private async pushStatusFor(deviceId: string, recording: boolean) {
    try {
      await kpturiApi.pushMicStatus(deviceId, {
        session_id: this.sessionId,
        session_status: this.sessionStatus,
        recording,
        mic_enabled: true,
      })
    } catch (error) {
      console.error('[MicHub] failed to push status', deviceId, error)
    }
  }

  /** Periodic status heartbeat so mics show "Online" in the portal even
   *  while no session is running (open channels are pushed by tick()). */
  private ensureKeepAlive() {
    if (this.keepAliveTimer !== null) return
    this.keepAliveTimer = window.setInterval(() => {
      const now = performance.now()
      if (now - this.lastKeepAliveAt < STATUS_PUSH_INTERVAL_MS) return
      this.lastKeepAliveAt = now
      // The hub device itself also reports status — otherwise it stays
      // "Offline" in the portal even while its mics are online.
      void this.pushStatusFor(this.hubDeviceId, false)
      for (const [micId, mic] of this.knownMics) {
        if (this.channels.has(micId)) continue
        void this.pushStatusFor(mic.deviceId, false)
      }
    }, STATUS_PUSH_INTERVAL_MS)
  }
}
