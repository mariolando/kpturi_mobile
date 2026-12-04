/**
 * Mic check before a meeting: 3 s of silence measure the room noise, then each
 * mic gets its own speaking turn ("fale no microfone N"). Each channel is
 * judged only on its own turn. Pure module — same file in the app and in the
 * totem (kpturi-rasp-assistant); the audio levels come from each platform.
 */

export type MicSample = { channel: number; rms: number; peak: number }
export type Issue = 'no_signal' | 'low' | 'noisy' | 'low_snr' | 'clipping'
export type ChannelResult = {
  channel: number
  noiseDb: number
  speechDb: number
  peak: number
  clippedPct: number
  issues: Issue[]
  ok: boolean
}

export const SILENCE_MS = 3000
export const TURN_MS = 5000

const NO_SIGNAL_DB = -50
const LOW_DB = -35
const NOISY_DB = -45
const MIN_SNR_DB = 15
const CLIP_PEAK = 0.98
const MAX_CLIPPED = 0.02

export const ISSUE_TEXT: Record<Issue, { title: string; tip: string }> = {
  no_signal: { title: 'Sem sinal', tip: 'Confira se o microfone está ligado, conectado e sem o botão de mudo.' },
  low: { title: 'Volume baixo', tip: 'Aproxime o microfone da boca (um palmo) ou aumente o ganho na interface.' },
  noisy: { title: 'Sala barulhenta', tip: 'Desligue ventiladores e ar-condicionado próximos ou afaste o microfone da fonte de ruído.' },
  low_snr: { title: 'Pouca voz em relação ao ruído', tip: 'Fale mais perto do microfone; a voz quase se mistura ao ruído da sala.' },
  clipping: { title: 'Distorcendo', tip: 'O som está alto demais: afaste um pouco o microfone ou diminua o ganho.' },
}

const toDb = (rms: number) => 20 * Math.log10(Math.max(rms, 1e-5))

function percentile(values: number[], p: number): number {
  if (!values.length) return -100
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]
}

export class MicCheck {
  private silence: number[][]
  private turn: number[][]
  private peaks: number[][]
  readonly channels: number

  constructor(channels: number) {
    this.channels = channels
    this.silence = Array.from({ length: channels }, () => [])
    this.turn = Array.from({ length: channels }, () => [])
    this.peaks = Array.from({ length: channels }, () => [])
  }

  /** phase: 'silence' or the channel whose speaking turn it is. */
  add(phase: 'silence' | number, s: MicSample): void {
    if (s.channel < 0 || s.channel >= this.channels) return
    if (phase === 'silence') this.silence[s.channel].push(toDb(s.rms))
    else if (phase === s.channel) {
      this.turn[s.channel].push(toDb(s.rms))
      this.peaks[s.channel].push(s.peak)
    }
  }

  results(): ChannelResult[] {
    return Array.from({ length: this.channels }, (_, ch) => {
      const noiseDb = percentile(this.silence[ch], 0.5)
      const speechDb = percentile(this.turn[ch], 0.9)
      const peaks = this.peaks[ch]
      const clippedPct = peaks.length ? peaks.filter((p) => p >= CLIP_PEAK).length / peaks.length : 0
      const issues: Issue[] = []
      if (speechDb < NO_SIGNAL_DB) issues.push('no_signal')
      else {
        if (speechDb < LOW_DB) issues.push('low')
        if (noiseDb > NOISY_DB) issues.push('noisy')
        if (speechDb - noiseDb < MIN_SNR_DB) issues.push('low_snr')
        if (clippedPct > MAX_CLIPPED) issues.push('clipping')
      }
      return { channel: ch, noiseDb, speechDb, peak: Math.max(0, ...peaks), clippedPct, issues, ok: issues.length === 0 }
    })
  }
}
