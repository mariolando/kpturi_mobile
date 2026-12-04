import { describe, expect, it } from 'vitest'
import { MicCheck, ISSUE_TEXT } from '../micCheck'

const db = (d: number) => 10 ** (d / 20)

/** Feeds `n` samples of a channel at a given level (dBFS) and peak. */
function feed(c: MicCheck, phase: 'silence' | number, channel: number, levelDb: number, peak: number, n = 30) {
  for (let i = 0; i < n; i++) c.add(phase, { channel, rms: db(levelDb), peak })
}

describe('micCheck', () => {
  it('a good mic passes', () => {
    const c = new MicCheck(1)
    feed(c, 'silence', 0, -60, 0.01)
    feed(c, 0, 0, -22, 0.5)
    const [r] = c.results()
    expect(r.ok).toBe(true)
    expect(r.issues).toEqual([])
    expect(Math.round(r.noiseDb)).toBe(-60)
    expect(Math.round(r.speechDb)).toBe(-22)
  })

  it('detects a dead / disconnected mic', () => {
    const c = new MicCheck(2)
    feed(c, 'silence', 0, -60, 0.01); feed(c, 'silence', 1, -90, 0)
    feed(c, 0, 0, -22, 0.5); feed(c, 1, 1, -90, 0)
    expect(c.results()[1].issues).toEqual(['no_signal'])
  })

  it('detects low volume, noisy room, low SNR and clipping', () => {
    const c = new MicCheck(4)
    ;[0, 1, 2, 3].forEach((ch) => feed(c, 'silence', ch, ch === 1 ? -38 : -60, 0.02))
    feed(c, 0, 0, -42, 0.05) // low
    feed(c, 1, 1, -30, 0.3) // noisy + low snr
    feed(c, 2, 2, -10, 1.0) // clipping
    feed(c, 3, 3, -22, 0.5) // ok
    const r = c.results()
    expect(r[0].issues).toEqual(['low'])
    expect(r[1].issues).toEqual(['noisy', 'low_snr'])
    expect(r[2].issues).toEqual(['clipping'])
    expect(r[3].ok).toBe(true)
  })

  it('a channel is judged only by its own speaking turn', () => {
    const c = new MicCheck(2)
    feed(c, 'silence', 0, -60, 0.01); feed(c, 'silence', 1, -60, 0.01)
    feed(c, 0, 0, -22, 0.5); feed(c, 0, 1, -30, 0.2) // bleed into ch1 during ch0's turn
    feed(c, 1, 1, -60, 0.01); feed(c, 1, 0, -60, 0.01) // ch1 silent on its own turn
    expect(c.results()[1].issues).toEqual(['no_signal'])
  })

  it('every issue has a title and a tip in Portuguese', () => {
    for (const k of Object.keys(ISSUE_TEXT)) {
      expect(ISSUE_TEXT[k as keyof typeof ISSUE_TEXT].title).toBeTruthy()
      expect(ISSUE_TEXT[k as keyof typeof ISSUE_TEXT].tip).toBeTruthy()
    }
  })
})
