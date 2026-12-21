import { describe, expect, it, vi } from 'vitest'

describe('webMic', () => {
  it('suspends once, waits for Android to release, resumes after the last reason', async () => {
    vi.resetModules()
    const m = await import('../webMic')
    const seen: boolean[] = []
    m.onWebMicChange((s) => seen.push(s))
    const wait = vi.fn(async () => undefined)
    await m.suspendWebMic('meeting', wait)
    await m.suspendWebMic('mic-test', wait)
    expect(wait).toHaveBeenCalledTimes(1) // only the first one waits
    expect(m.webMicSuspended()).toBe(true)
    m.resumeWebMic('meeting')
    expect(m.webMicSuspended()).toBe(true)
    m.resumeWebMic('mic-test')
    m.resumeWebMic('mic-test') // unknown reason: no-op
    expect(m.webMicSuspended()).toBe(false)
    expect(seen).toEqual([true, false])
  })
})
