/**
 * Device clock vs server clock (NTP-style over HTTP). Each recorded segment
 * carries `clock_offset_ms` (server - device) so the server puts every mic,
 * phone and totem on one timeline — speaker order and voice matching across
 * devices depend on it. Same file in the totem (kpturi-rasp-assistant).
 */

export type ClockSample = { t0: number; server: number; t1: number }

const MAX_RTT_MS = 3000

/** Offset from the cleanest sample (smallest round trip); null if none is usable. */
export function estimateOffset(samples: ClockSample[]): { offsetMs: number; rttMs: number } | null {
  let best: { offsetMs: number; rttMs: number } | null = null
  for (const s of samples) {
    const rtt = s.t1 - s.t0
    if (rtt < 0 || rtt > MAX_RTT_MS) continue
    if (!best || rtt < best.rttMs) best = { offsetMs: Math.round(s.server - (s.t0 + s.t1) / 2), rttMs: rtt }
  }
  return best
}

type Options = {
  fetchServerMs: () => Promise<number>
  now?: () => number
  samples?: number
}

export class ClockSync {
  private offsetMs = 0
  private synced = false
  private timer: ReturnType<typeof setInterval> | null = null
  private readonly o: Required<Options>

  constructor(opts: Options) {
    this.o = { now: () => Date.now(), samples: 5, ...opts }
  }

  async measure(): Promise<void> {
    const samples: ClockSample[] = []
    for (let i = 0; i < this.o.samples; i++) {
      try {
        const t0 = this.o.now()
        const server = await this.o.fetchServerMs()
        samples.push({ t0, server, t1: this.o.now() })
      } catch {
        // offline: keep what we had
      }
    }
    const est = estimateOffset(samples)
    if (est) {
      this.offsetMs = est.offsetMs
      this.synced = true
    }
  }

  /** Measures now and every `everyMs` (default 10 min). */
  start(everyMs = 10 * 60_000): void {
    if (this.timer) return
    void this.measure()
    this.timer = setInterval(() => void this.measure(), everyMs)
  }

  metadata(): { clock_synced: boolean; clock_offset_ms: number } {
    return { clock_synced: this.synced, clock_offset_ms: this.synced ? this.offsetMs : 0 }
  }
}
