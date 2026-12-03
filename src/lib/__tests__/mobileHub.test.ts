import { describe, expect, it, vi } from 'vitest'
import { MobileHub } from '../mobileHub'

const T0 = Date.parse('2026-12-03T10:00:00.000Z')

function hub(over: Partial<ConstructorParameters<typeof MobileHub>[0]> = {}) {
  const registerMic = vi.fn(async () => undefined)
  const h = new MobileHub({ phoneId: 'phone-1', registerMic, ...over })
  return { h, registerMic }
}

/** Levels every 100 ms for `ms`, each channel at the given rms. */
function feed(h: MobileHub, from: number, ms: number, rms: number[]) {
  for (let t = from; t < from + ms; t += 100) rms.forEach((r, ch) => h.onLevel({ channel: ch, rms: r, speaking: r > 0.02 }, t))
}

const seg = (channel: number, startMs: number, durationSeconds: number) => ({
  channel, filePath: `recordings/c${channel}-${startMs}.ogg`, startedAt: new Date(startMs).toISOString(),
  durationSeconds, sampleRate: 16000 as const, channels: 1 as const, pcmSizeBytes: durationSeconds * 32000,
})

const base = (channel: number) => ({
  segment_id: `s${channel}`, device_id: `phone-1:ch${channel}`, session_id: 's1',
  started_at: '', duration_seconds: 0, sample_rate: 16000, channels: 1, pcm_size_bytes: 0,
})

describe('mobileHub', () => {
  it('setup registers one mic per channel with name and owner', async () => {
    const { h, registerMic } = hub()
    h.configure([{ name: 'Presidência', ownerId: 'u1', ownerName: 'Ana' }, { name: 'Vereador 2', ownerId: 'u2', ownerName: 'Bruno' }])
    await h.setup(2)
    expect(registerMic).toHaveBeenCalledWith({ mic_id: 'ch0', name: 'Presidência', owner_user_id: 'u1' })
    expect(registerMic).toHaveBeenCalledWith({ mic_id: 'ch1', name: 'Vereador 2', owner_user_id: 'u2' })
  })

  it('automix keeps loudest and suppresses bleed', async () => {
    const { h } = hub()
    await h.setup(2)
    feed(h, T0 - 3000, 3000, [0.003, 0.003]) // learn the room noise
    feed(h, T0, 4000, [0.2, 0.05]) // Ana speaks into ch0, ch1 picks up the bleed
    expect(h.onSegment(seg(0, T0, 4), base(0))?.device_id).toBe('phone-1:ch0')
    expect(h.onSegment(seg(1, T0, 4), base(1))).toBeNull()
  })

  it('a real speaker change hands the floor over', async () => {
    const { h } = hub()
    await h.setup(2)
    feed(h, T0 - 3000, 3000, [0.003, 0.003])
    feed(h, T0, 3000, [0.2, 0.04])
    feed(h, T0 + 3000, 3000, [0.04, 0.25])
    expect(h.onSegment(seg(1, T0 + 3000, 3), base(1))?.device_id).toBe('phone-1:ch1')
    expect(h.onSegment(seg(0, T0 + 3000, 3), base(0))).toBeNull()
  })

  it('muted channel produces no segment', async () => {
    const { h } = hub()
    await h.setup(2)
    h.setMuted(0, true)
    feed(h, T0, 3000, [0.2, 0.001])
    expect(h.onSegment(seg(0, T0, 3), base(0))).toBeNull()
  })

  it('names the speaker of each channel', async () => {
    const { h } = hub()
    h.configure([{ name: 'Mesa', ownerId: 'u1', ownerName: 'Ana' }])
    await h.setup(1)
    feed(h, T0, 2000, [0.2])
    expect(h.onSegment(seg(0, T0, 2), base(0))?.speaker_name).toBe('Ana')
  })

  it('usb unplug falls back to channel 0 and keeps session', async () => {
    const { h } = hub()
    await h.setup(4)
    h.onInputChanged({ inputName: 'Microfone do aparelho', channels: 1 })
    expect(h.warning()).toBe('A interface USB foi desconectada. A gravação continua pelo microfone do aparelho.')
    expect(h.fallback()).toBe(true)
    feed(h, T0, 2000, [0.2])
    expect(h.onSegment(seg(0, T0, 2), base(0))?.device_id).toBe('phone-1:ch0')
  })

  it('fewer channels than expected shows warning', async () => {
    const { h } = hub()
    h.configure([{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }])
    h.started(2, 'USB Audio CODEC')
    expect(h.warning()).toBe('Este aparelho só separa 2 canais desta interface.')
  })
})
