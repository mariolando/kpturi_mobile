import { describe, expect, it, vi } from 'vitest'
import { recordNativeChunk, ASSISTANT_CAPTURE_SESSION, TIMEOUT_MARGIN_MS } from '../nativeChunk'

function setup() {
  const listeners: Record<string, (e: any) => void> = {}
  const timers: Array<() => void> = []
  const deps = {
    recorder: {
      start: vi.fn(async () => ({ channels: 1, inputName: 'USB' })),
      stop: vi.fn(async () => undefined),
      addListener: vi.fn(async (ev: string, cb: any) => { listeners[ev] = cb; return { remove: vi.fn(async () => undefined) } }) as any,
    },
    deviceId: async () => 'p1',
    readBlob: vi.fn(async () => new Blob(['x'])),
    discard: vi.fn(async () => undefined),
    now: () => 10_000,
    setTimeout: (fn: () => void) => { timers.push(fn); return timers.length },
    clearTimeout: () => undefined,
  }
  const opts = { maxMs: 3000, inputId: '9', vad: { speechRms: 0.015, minPeakRms: 0.01, silenceMs: 700 } }
  const seg = (name: string) => ({ channel: 0, filePath: `recordings/${name}.ogg`, startedAt: '', durationSeconds: 2, sampleRate: 48000, channels: 1, pcmSizeBytes: 1 })
  return { deps, listeners, timers, opts, seg }
}
const tick = () => new Promise((r) => setTimeout(r, 0))

describe('recordNativeChunk', () => {
  it('starts the dedicated session on the external input and returns the first segment, then cleans up', async () => {
    const { deps, listeners, opts, seg } = setup()
    const levels: number[] = []
    const p = recordNativeChunk(deps, { ...opts, onLevel: (r) => levels.push(r) })
    await tick()
    listeners.level({ rms: 0.2 })
    listeners.segment(seg('a'))
    listeners.segment(seg('b'))
    const r = await p
    expect(deps.recorder.start).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: ASSISTANT_CAPTURE_SESSION, inputId: '9', meterOnly: false, vad: { speechRms: 0.015, minPeakRms: 0.01, silenceMs: 700, maxSegmentMs: 3000 },
    }))
    expect(r.heardSpeech).toBe(true)
    expect(r.blob.size).toBe(1)
    expect(r.speechEndAt).toBe(9300)
    expect(levels).toEqual([0.2])
    expect(deps.recorder.stop).toHaveBeenCalled()
    expect(deps.discard).toHaveBeenCalledWith('recordings/a.ogg')
    expect(deps.discard).toHaveBeenCalledWith('recordings/b.ogg')
  })
  it('timeout without segment resolves as silence', async () => {
    const { deps, timers, opts } = setup()
    const p = recordNativeChunk(deps, opts)
    await tick()
    timers[0]()
    const r = await p
    expect(r.heardSpeech).toBe(false)
    expect(deps.readBlob).not.toHaveBeenCalled()
    expect(deps.recorder.stop).toHaveBeenCalled()
    expect(TIMEOUT_MARGIN_MS).toBeGreaterThan(0)
  })
  it('abort ends the capture and still deletes the file when reading fails', async () => {
    const { deps, listeners, opts, seg } = setup()
    deps.readBlob.mockRejectedValueOnce(new Error('boom'))
    let abort = () => {}
    const p = recordNativeChunk(deps, { ...opts, registerAbort: (a) => { abort = a } })
    await tick()
    listeners.segment(seg('c'))
    await expect(p).rejects.toThrow('boom')
    expect(deps.discard).toHaveBeenCalledWith('recordings/c.ogg')
    expect(typeof abort).toBe('function')
  })
})
