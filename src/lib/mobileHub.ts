/**
 * Multichannel USB interface as a mic hub, on top of the native recorder's
 * per-channel `level` and `segment` events. Same floor rule as the kiosk's
 * micHub automix: a channel takes the floor when its level above its own
 * learned room noise beats the current one by `switchMarginDb` (after
 * `minHoldMs`). A segment is uploaded only if its channel held the floor for
 * most of it — the same voice bleeding into the other mics is dropped, so
 * nobody is transcribed twice.
 */
import type { SegmentMetadata } from './diskQueue'
import type { InputChanged, LevelEvent, SegmentReady } from '../plugins/kpturiRecorder/definitions'

export type ChannelConfig = { name: string; ownerId?: string | null; ownerName?: string }

type Options = {
  phoneId: string
  registerMic: (body: { mic_id: string; name: string; owner_user_id?: string | null }) => Promise<unknown>
  switchMarginDb?: number
  minHoldMs?: number
  minSpeechExcessDb?: number
}

const NOISE_FLOOR_START_DB = -50
const NOISE_FLOOR_MIN_DB = -80
const NOISE_FLOOR_MAX_DB = -20
const NOISE_ADAPT_ALPHA = 0.05
const NOISE_IDLE_MARGIN_DB = 6
const FLOOR_SHARE_TO_KEEP = 0.5
const TIMELINE_KEEP_MS = 10 * 60_000

const CONFIG_KEY = 'kpturi.hubChannels'

export class MobileHub {
  private channels = 0
  private config: ChannelConfig[] = []
  private noise: number[] = []
  private excess: number[] = []
  private muted = new Set<number>()
  private active: number | null = null
  private activeSince = 0
  /** Who held the floor since when (ms epoch), oldest first. */
  private timeline: Array<{ at: number; ch: number | null }> = []
  private warn = ''
  private isFallback = false
  private readonly o: Required<Options>
  private listeners = new Set<() => void>()

  constructor(opts: Options) {
    this.o = { switchMarginDb: 4, minHoldMs: 800, minSpeechExcessDb: 6, ...opts }
    try {
      this.config = JSON.parse(localStorage.getItem(CONFIG_KEY) || '[]') as ChannelConfig[]
    } catch {
      this.config = []
    }
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  private changed() {
    this.listeners.forEach((cb) => cb())
  }

  configure(config: ChannelConfig[]): void {
    this.config = config
    try { localStorage.setItem(CONFIG_KEY, JSON.stringify(config)) } catch { /* private mode */ }
    this.changed()
  }

  channelConfig(): ChannelConfig[] {
    return Array.from({ length: Math.max(this.channels, this.config.length) }, (_, i) => this.config[i] ?? { name: `Microfone ${i + 1}` })
  }

  /** Registers mics ch0..chN-1 with the name and owner chosen on screen. */
  async setup(channels: number): Promise<void> {
    this.channels = channels
    this.noise = Array(channels).fill(NOISE_FLOOR_START_DB)
    this.excess = Array(channels).fill(0)
    this.active = null
    this.timeline = []
    this.isFallback = false
    this.warn = ''
    const cfg = this.channelConfig()
    for (let i = 0; i < channels; i++) {
      await this.o.registerMic({ mic_id: `ch${i}`, name: cfg[i].name, owner_user_id: cfg[i].ownerId ?? null })
    }
    this.changed()
  }

  expectedChannels(): number {
    return Math.max(1, this.config.length)
  }

  /** What the recorder really opened (Android may merge to stereo). */
  started(channels: number, inputName: string): void {
    const expected = this.config.length
    if (expected > channels) this.warn = `Este aparelho só separa ${channels} ${channels === 1 ? 'canal' : 'canais'} desta interface.`
    if (channels !== this.channels) {
      this.channels = channels
      this.noise = Array(channels).fill(NOISE_FLOOR_START_DB)
      this.excess = Array(channels).fill(0)
    }
    void inputName
    this.changed()
  }

  setMuted(channel: number, muted: boolean): void {
    if (muted) this.muted.add(channel)
    else this.muted.delete(channel)
    this.changed()
  }

  isMuted(channel: number): boolean {
    return this.muted.has(channel)
  }

  warning(): string {
    return this.warn
  }

  fallback(): boolean {
    return this.isFallback
  }

  activeChannel(): number | null {
    return this.active
  }

  onInputChanged(i: InputChanged): void {
    if (this.channels > 1 && i.channels < 2) {
      this.isFallback = true
      this.channels = 1
      this.active = null
      this.warn = 'A interface USB foi desconectada. A gravação continua pelo microfone do aparelho.'
      this.changed()
    }
  }

  onLevel(l: LevelEvent, now = Date.now()): void {
    if (l.channel >= this.channels) return
    const db = 20 * Math.log10(Math.max(l.rms, 1e-6))
    const floor = this.noise[l.channel]
    if (db < floor + NOISE_IDLE_MARGIN_DB) {
      this.noise[l.channel] = Math.min(NOISE_FLOOR_MAX_DB, Math.max(NOISE_FLOOR_MIN_DB, floor + (db - floor) * NOISE_ADAPT_ALPHA))
    }
    this.excess[l.channel] = this.muted.has(l.channel) ? 0 : db - this.noise[l.channel]
    // Decide once per tick (after the last channel of the tick reported).
    if (l.channel === this.channels - 1) this.decide(now)
  }

  private decide(now: number): void {
    let top = -1
    for (let ch = 0; ch < this.channels; ch++) if (top < 0 || this.excess[ch] > this.excess[top]) top = ch
    const speech = top >= 0 && this.excess[top] >= this.o.minSpeechExcessDb
    if (this.active === null) {
      if (speech) this.setActive(top, now)
      return
    }
    if (top === this.active) return
    const current = this.excess[this.active]
    if (current < this.o.minSpeechExcessDb && !speech) return
    if (now - this.activeSince < this.o.minHoldMs && current >= this.o.minSpeechExcessDb) return
    if (speech && this.excess[top] >= current + this.o.switchMarginDb) this.setActive(top, now)
  }

  private setActive(ch: number, now: number) {
    this.active = ch
    this.activeSince = now
    this.timeline.push({ at: now, ch })
    const cutoff = now - TIMELINE_KEEP_MS
    while (this.timeline.length > 1 && this.timeline[1].at < cutoff) this.timeline.shift()
    this.changed()
  }

  /** Share (0..1) of [from, to) during which `ch` held the floor. */
  private floorShare(ch: number, from: number, to: number): number {
    if (to <= from) return 0
    let held = 0
    for (let i = 0; i < this.timeline.length; i++) {
      const start = Math.max(this.timeline[i].at, from)
      const end = Math.min(this.timeline[i + 1]?.at ?? Infinity, to)
      if (end > start && this.timeline[i].ch === ch) held += end - start
    }
    return held / (to - from)
  }

  /** Metadata to upload, or null when the channel is muted or only bleed. */
  onSegment(s: SegmentReady, base: SegmentMetadata): SegmentMetadata | null {
    if (this.muted.has(s.channel)) return null
    const cfg = this.channelConfig()[s.channel]
    const meta: SegmentMetadata = {
      ...base,
      device_id: `${this.o.phoneId}:ch${s.channel}`,
      speaker_name: cfg?.ownerName || cfg?.name || base.speaker_name,
    }
    if (this.channels <= 1 || this.isFallback) return meta
    const from = Date.parse(s.startedAt)
    const share = this.floorShare(s.channel, from, from + s.durationSeconds * 1000)
    return share >= FLOOR_SHARE_TO_KEEP ? meta : null
  }
}
