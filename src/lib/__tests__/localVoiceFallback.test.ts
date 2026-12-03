import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.doUnmock('vosk-browser')
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('local voice fallback', () => {
  it('slow first inference falls back to server', async () => {
    const { LocalVoiceEngine, FIRST_INFERENCE_MAX_MS } = await import('../localVoice')
    const engine = new LocalVoiceEngine()
    engine.status = 'ready'
    engine.markFed(1000)
    engine.markAnswered(1000 + FIRST_INFERENCE_MAX_MS + 1)
    expect(engine.status).toBe('failed')
  })

  it('fast first inference keeps local mode', async () => {
    const { LocalVoiceEngine } = await import('../localVoice')
    const engine = new LocalVoiceEngine()
    engine.status = 'ready'
    engine.markFed(1000)
    engine.markAnswered(1300)
    engine.markAnswered(9000) // only the first answer is measured
    expect(engine.status).toBe('ready')
  })

  it('model load error falls back to server', async () => {
    vi.stubGlobal('Worker', class {})
    vi.stubGlobal('fetch', vi.fn(async () => new Response('sessão\nencerrar\n')))
    vi.doMock('vosk-browser', () => ({
      Model: class {
        private handlers: Record<string, (m: unknown) => void> = {}
        constructor() { setTimeout(() => this.handlers.error?.({ error: 'download failed' }), 0) }
        on(event: string, cb: (m: unknown) => void) { this.handlers[event] = cb }
        terminate() {}
      },
    }))
    const { LocalVoiceEngine } = await import('../localVoice')
    const engine = new LocalVoiceEngine()
    await engine.load()
    expect(engine.status).toBe('failed')
  })
})
