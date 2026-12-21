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

describe('getUserMedia guard', () => {
  it('stops every WebView mic stream on suspend and refuses new ones until resumed', async () => {
    vi.resetModules()
    const tracks: Array<{ stop: ReturnType<typeof vi.fn>; readyState: string }> = []
    const md = {
      getUserMedia: vi.fn(async () => {
        const t = { stop: vi.fn(function (this: any) { this.readyState = 'ended' }), readyState: 'live' }
        tracks.push(t)
        return { getTracks: () => [t], getAudioTracks: () => [t] } as unknown as MediaStream
      }),
    }
    const m = await import('../webMic')
    m.installGetUserMediaGuard(md as unknown as MediaDevices)
    await md.getUserMedia({ audio: true })
    await md.getUserMedia({ audio: true }) // a second holder (e.g. the command recorder)
    await m.suspendWebMic('mic-test', async () => undefined)
    expect(tracks.every((t) => t.stop.mock.calls.length === 1)).toBe(true)
    await expect(md.getUserMedia({ audio: true })).rejects.toThrow()
    m.resumeWebMic('mic-test')
    await expect(md.getUserMedia({ audio: true })).resolves.toBeTruthy()
  })
})
