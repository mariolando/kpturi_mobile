import { describe, expect, it, vi } from 'vitest'
import { createPresence } from '../presence'

function setup(recording = false, channels = 1) {
  const pushes: Array<{ id: string; body: any }> = []
  const timers: Array<{ fn: () => void; ms: number }> = []
  const p = createPresence({
    register: vi.fn(async () => 'phone-1'),
    push: vi.fn(async (id: string, body: any) => { pushes.push({ id, body }) }),
    state: () => ({ recording, sessionId: recording ? 's1' : '', channels, speaker: 'Ana' }),
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length },
    clearTimer: () => undefined,
  })
  return { p, pushes, timers }
}

describe('presence', () => {
  it('registers then reports the phone and its mic as online', async () => {
    const { p, pushes, timers } = setup()
    await p.start()
    expect(pushes.map((x) => x.id)).toEqual(['phone-1', 'phone-1:ch0'])
    expect(pushes[1].body).toMatchObject({ recording: false, mic_enabled: true, session_status: 'draft', speaker_name: 'Ana' })
    expect(timers[0].ms).toBe(30_000)
  })

  it('reports every channel as recording, more often, during a meeting', async () => {
    const { p, pushes, timers } = setup(true, 3)
    await p.start()
    expect(pushes.map((x) => x.id)).toEqual(['phone-1', 'phone-1:ch0', 'phone-1:ch1', 'phone-1:ch2'])
    expect(pushes[1].body).toMatchObject({ recording: true, session_id: 's1', session_status: 'active' })
    expect(timers[0].ms).toBe(10_000)
  })

  it('a failed push does not stop the heartbeat', async () => {
    const { p, timers } = setup()
    ;(p as any)._deps.push.mockRejectedValueOnce(new TypeError('offline'))
    await p.start()
    expect(timers).toHaveLength(1)
  })
})
