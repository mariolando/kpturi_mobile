import { describe, expect, it, vi } from 'vitest'
import { createMeetingRecorder, type MeetingDeps } from '../meetingRecorder'
import { matchLocalIntent } from '../localIntents'

function deps(over: Partial<MeetingDeps> = {}) {
  const listeners: Record<string, (e: any) => void> = {}
  const intervals: Array<() => void> = []
  const calls: string[] = []
  const d: MeetingDeps = {
    recorder: {
      start: vi.fn(async () => { calls.push('start'); return { channels: 1, inputName: 'Microfone' } }),
      stop: vi.fn(async () => { calls.push('stop') }),
      addListener: vi.fn(async (event: string, cb: (e: any) => void) => {
        listeners[event] = cb
        return { remove: async () => { delete listeners[event] } }
      }) as any,
    },
    api: {
      registerDevice: vi.fn(async () => { calls.push('registerDevice') }),
      registerMic: vi.fn(async () => { calls.push('registerMic') }),
      voiceTuning: vi.fn(async () => ({ vad_silence_ms: 700, vad_speech_rms: 0.015, vad_min_peak_rms: 0.04 })),
      sessionStatus: vi.fn(async () => ({ status: 'active' })),
      endSession: vi.fn(async () => new Response('{}', { status: 200 })),
    },
    queue: { enqueue: vi.fn(async () => undefined) },
    outbox: { push: vi.fn(async () => undefined) },
    deviceId: async () => 'phone-1',
    me: () => ({ id: 'u1', name: 'Ana Souza', role: 'user', organization_id: 'org-1' }),
    org: () => 'org-1',
    platform: () => 'android',
    setInterval: (fn) => { intervals.push(fn); return intervals.length },
    clearInterval: () => undefined,
    ...over,
  }
  return { d, listeners, intervals, calls }
}

describe('meetingRecorder', () => {
  it('begin registers device then starts recorder with voice_tuning', async () => {
    const { d, calls, listeners } = deps()
    const rec = createMeetingRecorder(d)
    await rec.begin('s1', { onEnded: () => undefined })
    expect(calls).toEqual(['registerDevice', 'registerMic', 'start'])
    expect(Object.keys(listeners)).toContain('error')
    expect(d.api.registerDevice).toHaveBeenCalledWith({ device_id: 'phone-1', name: 'Celular de Ana Souza', platform: 'android', organization_id: 'org-1' })
    expect(d.api.registerMic).toHaveBeenCalledWith('phone-1', { mic_id: 'ch0', name: 'Ana Souza' })
    expect(d.recorder.start).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 's1', deviceId: 'phone-1', multichannel: false, bitrate: 48000,
      vad: { speechRms: 0.015, minPeakRms: 0.04, silenceMs: 700, maxSegmentMs: 30000 },
    }))
    expect(rec.active()).toBe(true)
  })

  it('begin with callMode starts the recorder in call mode without the hub', async () => {
    const hub = {
      setup: vi.fn(async () => undefined), expectedChannels: () => 2, started: vi.fn(),
      onLevel: vi.fn(), onInputChanged: vi.fn(), onSegment: vi.fn(() => null),
    }
    const { d, listeners } = deps({ hub: () => hub })
    const rec = createMeetingRecorder(d)
    await rec.begin('s1', { onEnded: () => undefined, callMode: true })
    expect(d.recorder.start).toHaveBeenCalledWith(expect.objectContaining({ callMode: true, multichannel: false }))
    // Call audio is far quieter than a meeting: nothing is dropped as silence.
    expect(d.recorder.start).toHaveBeenCalledWith(expect.objectContaining({ vad: expect.objectContaining({ speechRms: 0, minPeakRms: 0, maxSegmentMs: 30000 }) }))
    expect(hub.setup).not.toHaveBeenCalled()
    listeners.segment({ channel: 0, filePath: 'recordings/c-1.ogg', startedAt: '2026-12-11T10:00:00Z', durationSeconds: 2, sampleRate: 16000, channels: 1, pcmSizeBytes: 64000 })
    await vi.waitFor(() => expect(d.queue.enqueue).toHaveBeenCalled())
    // Both voices of the call are on this one mic: the server splits them.
    expect((d.queue.enqueue as any).mock.calls[0][0].metadata.speaker_name).toBe('')
  })

  it('external mic: the WebView mic is released before the recorder opens it, reopened after', async () => {
    const order: string[] = []
    const webMic = { suspend: vi.fn(async () => { order.push('suspend') }), resume: vi.fn(() => { order.push('resume') }) }
    const { d } = deps({ webMic, hasExternalInput: async () => true })
    ;(d.recorder.start as any).mockImplementation(async () => { order.push('start'); return { channels: 1, inputName: 'USB' } })
    ;(d.recorder.stop as any).mockImplementation(async () => { order.push('stop') })
    const rec = createMeetingRecorder(d)
    await rec.begin('s1', { onEnded: () => undefined })
    await rec.finish()
    expect(order).toEqual(['suspend', 'start', 'stop', 'resume'])
  })

  it('built-in mic only: the WebView mic is left alone', async () => {
    const webMic = { suspend: vi.fn(async () => undefined), resume: vi.fn() }
    const { d } = deps({ webMic, hasExternalInput: async () => false })
    await createMeetingRecorder(d).begin('s1', { onEnded: () => undefined })
    expect(webMic.suspend).not.toHaveBeenCalled()
  })

  it('segment event enqueues with recording startedAt', async () => {
    const { d, listeners } = deps({ clock: () => ({ clock_synced: true, clock_offset_ms: -250 }) })
    const rec = createMeetingRecorder(d)
    await rec.begin('s1', { onEnded: () => undefined })
    listeners.segment({ channel: 0, filePath: 'recordings/abc-123.ogg', startedAt: '2026-12-03T10:00:01.500Z', durationSeconds: 3.2, sampleRate: 16000, channels: 1, pcmSizeBytes: 102400 })
    await vi.waitFor(() => expect(d.queue.enqueue).toHaveBeenCalled())
    expect(d.queue.enqueue).toHaveBeenCalledWith({
      filePath: 'recordings/abc-123.ogg',
      metadata: {
        segment_id: 'abc-123', device_id: 'phone-1:ch0', session_id: 's1', speaker_name: 'Ana Souza',
        started_at: '2026-12-03T10:00:01.500Z', duration_seconds: 3.2, sample_rate: 16000, channels: 1, pcm_size_bytes: 102400,
        clock_synced: true, clock_offset_ms: -250,
      },
    })
  })

  it('segment dropped by the hub is deleted, never queued', async () => {
    const discard = vi.fn(async () => undefined)
    const hub = {
      setup: vi.fn(async () => undefined), expectedChannels: () => 2, started: vi.fn(),
      onLevel: vi.fn(), onInputChanged: vi.fn(), onSegment: vi.fn(() => null),
    }
    const { d, listeners } = deps({ discard, hub: () => hub })
    const rec = createMeetingRecorder(d)
    await rec.begin('s1', { onEnded: () => undefined })
    listeners.segment({ channel: 1, filePath: 'recordings/x.ogg', startedAt: '2026-12-03T10:00:00Z', durationSeconds: 2, sampleRate: 16000, channels: 1, pcmSizeBytes: 64000 })
    await vi.waitFor(() => expect(discard).toHaveBeenCalledWith('recordings/x.ogg'))
    expect(d.queue.enqueue).not.toHaveBeenCalled()
  })

  it('status ended triggers finish and keeps queue', async () => {
    const { d, intervals } = deps()
    const onEnded = vi.fn()
    const rec = createMeetingRecorder(d)
    await rec.begin('s1', { onEnded })
    ;(d.api.sessionStatus as any).mockResolvedValueOnce({ status: 'ended' })
    intervals[0]()
    await vi.waitFor(() => expect(onEnded).toHaveBeenCalledTimes(1))
    expect(d.recorder.stop).toHaveBeenCalledTimes(1)
    expect(rec.active()).toBe(false)
  })

  it('end of an unanswered call tells the server', async () => {
    const { d } = deps()
    const rec = createMeetingRecorder(d)
    await rec.begin('s1', { onEnded: () => undefined, callMode: true })
    await rec.end('s1', { answered: false })
    expect(d.api.endSession).toHaveBeenCalledWith('s1', { answered: false })
    expect(d.recorder.stop).toHaveBeenCalled()
  })

  it('end offline goes to outbox', async () => {
    const { d } = deps()
    ;(d.api.endSession as any).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const rec = createMeetingRecorder(d)
    await rec.begin('s1', { onEnded: () => undefined })
    const result = await rec.end('s1')
    expect(result).toEqual({ queued: true })
    expect(d.outbox.push).toHaveBeenCalledWith(expect.objectContaining({ kind: 'end', session_id: 's1' }))
    expect(d.recorder.stop).toHaveBeenCalled()
  })

  it('end offline of an unanswered call keeps answered=false in the outbox', async () => {
    const { d } = deps()
    ;(d.api.endSession as any).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const rec = createMeetingRecorder(d)
    await rec.begin('s1', { onEnded: () => undefined, callMode: true })
    const result = await rec.end('s1', { answered: false })
    expect(result).toEqual({ queued: true })
    expect(d.outbox.push).toHaveBeenCalledWith(expect.objectContaining({ kind: 'end', session_id: 's1', answered: false }))
    expect(d.recorder.stop).toHaveBeenCalled()
  })

  it('end refused by the server is reported', async () => {
    const { d } = deps()
    ;(d.api.endSession as any).mockResolvedValueOnce(new Response('{"detail":"Só quem criou a sessão pode encerrar"}', { status: 403 }))
    const rec = createMeetingRecorder(d)
    await expect(rec.end('s1')).rejects.toThrow('Só quem criou a sessão pode encerrar')
  })

  it("intent 'entrar na sessão em andamento' maps to join", () => {
    expect(matchLocalIntent('entrar na sessão em andamento')?.intent).toBe('join_session')
    expect(matchLocalIntent('entrar na reunião')?.intent).toBe('join_session')
  })

  it('preferExternal=false keeps the WebView mic and asks the recorder for the phone mic', async () => {
    const suspend = vi.fn(async () => undefined)
    const { d } = deps({ webMic: { suspend, resume: vi.fn() }, hasExternalInput: async () => true, preferExternal: () => false })
    await createMeetingRecorder(d).begin('s1', { onEnded: () => undefined })
    expect(suspend).not.toHaveBeenCalled()
    expect(d.recorder.start).toHaveBeenCalledWith(expect.objectContaining({ preferExternal: false }))
  })

  it('default preferExternal suspends the WebView mic when an external input exists', async () => {
    const suspend = vi.fn(async () => undefined)
    const { d } = deps({ webMic: { suspend, resume: vi.fn() }, hasExternalInput: async () => true })
    await createMeetingRecorder(d).begin('s1', { onEnded: () => undefined })
    expect(suspend).toHaveBeenCalledWith('meeting')
    expect((d.recorder.start as any).mock.calls[0][0].preferExternal).toBeUndefined()
  })
})
