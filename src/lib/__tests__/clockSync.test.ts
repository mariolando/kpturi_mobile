import { describe, expect, it } from 'vitest'
import { ClockSync, estimateOffset } from '../clockSync'

describe('clockSync', () => {
  it('uses the round trip with the smallest delay (NTP style)', () => {
    // device is 1500 ms behind the server; second sample has the cleanest round trip
    const samples = [
      { t0: 1000, server: 2700, t1: 1400 }, // rtt 400
      { t0: 2000, server: 3550, t1: 2100 }, // rtt 100 → offset 3550 - 2050 = 1500
      { t0: 3000, server: 4800, t1: 3600 }, // rtt 600
    ]
    expect(estimateOffset(samples)).toEqual({ offsetMs: 1500, rttMs: 100 })
  })

  it('reports synced metadata after a good measurement', async () => {
    let now = 10_000
    const clock = new ClockSync({
      now: () => now,
      fetchServerMs: async () => { now += 80; return 10_000 + 40 - 250 }, // device 250 ms ahead
      samples: 3,
    })
    expect(clock.metadata()).toEqual({ clock_synced: false, clock_offset_ms: 0 })
    await clock.measure()
    expect(clock.metadata()).toEqual({ clock_synced: true, clock_offset_ms: -250 })
  })

  it('a slow or failed measurement keeps the previous offset but marks unsynced when never measured', async () => {
    const clock = new ClockSync({ now: () => 0, fetchServerMs: async () => { throw new Error('offline') }, samples: 2 })
    await clock.measure()
    expect(clock.metadata()).toEqual({ clock_synced: false, clock_offset_ms: 0 })
  })

  it('ignores round trips slower than 3 s', () => {
    expect(estimateOffset([{ t0: 0, server: 5000, t1: 4000 }])).toBeNull()
  })
})
