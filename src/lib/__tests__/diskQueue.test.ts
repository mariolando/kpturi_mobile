import { describe, expect, it, vi } from 'vitest'
import { DiskQueue, memoryFs, type QueueFs } from '../diskQueue'

const META = (id: string) => ({ segment_id: id, device_id: 'phone-1', session_id: 's1', started_at: '2026-12-03T10:00:00Z', duration_seconds: 3 })

function harness(fs: QueueFs, responses: Array<number | 'network'>) {
  const timers: Array<{ fn: () => void; ms: number }> = []
  const sent: string[] = []
  const send = vi.fn(async (item: { metadata: { segment_id: string } }) => {
    sent.push(item.metadata.segment_id)
    const next = responses.shift() ?? 202
    if (next === 'network') throw new TypeError('Failed to fetch')
    return new Response(JSON.stringify({ status: 'accepted' }), { status: next })
  })
  const refresh = vi.fn(async (): Promise<'ok' | 'expired' | 'unavailable'> => 'ok')
  const q = new DiskQueue({
    fs, send, refresh,
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length },
    clearTimer: () => undefined,
    log: () => undefined,
  })
  const tick = async () => {
    const t = timers.shift()
    t?.fn()
    await q.idle()
    return t?.ms
  }
  return { q, send, sent, refresh, timers, tick }
}

describe('diskQueue', () => {
  it('keeps retrying on network error without dropping', async () => {
    const fs = memoryFs({ 'rec/a.ogg': 'AAA' })
    const h = harness(fs, ['network', 'network', 503, 429, 408, 202])
    await h.q.start()
    await h.q.enqueue({ filePath: 'rec/a.ogg', metadata: META('a') })
    await h.q.idle()
    const delays: Array<number | undefined> = []
    for (let i = 0; i < 5; i++) {
      expect(await h.q.pending()).toBe(1)
      delays.push(await h.tick())
    }
    expect(delays).toEqual([2000, 4000, 8000, 16000, 32000])
    expect(await h.q.pending()).toBe(0)
    expect(fs.exists('rec/a.ogg')).toBe(false)
  })

  it('backoff is capped at 300 s', async () => {
    const { backoffDelay } = await import('../diskQueue')
    expect(backoffDelay(1)).toBe(2000)
    expect(backoffDelay(20)).toBe(300000)
  })

  it('401 refresh then success removes file', async () => {
    const fs = memoryFs({ 'rec/a.ogg': 'AAA' })
    const h = harness(fs, [401, 202])
    await h.q.start()
    await h.q.enqueue({ filePath: 'rec/a.ogg', metadata: META('a') })
    await h.q.idle()
    expect(h.refresh).toHaveBeenCalledTimes(1)
    expect(h.sent).toEqual(['a', 'a'])
    expect(await h.q.pending()).toBe(0)
    expect(fs.exists('rec/a.ogg')).toBe(false)
  })

  it('401 with failed refresh pauses until the next login', async () => {
    const fs = memoryFs({ 'rec/a.ogg': 'AAA' })
    const h = harness(fs, [401, 202])
    h.refresh.mockResolvedValueOnce('expired')
    await h.q.start()
    await h.q.enqueue({ filePath: 'rec/a.ogg', metadata: META('a') })
    await h.q.idle()
    expect(h.timers).toHaveLength(0)
    expect(await h.q.pending()).toBe(1)
    h.q.resumeAfterLogin()
    await h.q.idle()
    expect(await h.q.pending()).toBe(0)
  })

  it('401 with the server unreachable for renewal retries later instead of pausing', async () => {
    const fs = memoryFs({ 'rec/a.ogg': 'AAA' })
    const h = harness(fs, [401, 202])
    h.refresh.mockResolvedValueOnce('unavailable')
    await h.q.start()
    await h.q.enqueue({ filePath: 'rec/a.ogg', metadata: META('a') })
    await h.q.idle()
    expect(h.timers).toHaveLength(1)
    await h.tick()
    expect(await h.q.pending()).toBe(0)
  })

  it('409 moves to rejected not deleted', async () => {
    const fs = memoryFs({ 'rec/a.ogg': 'AAA', 'rec/b.ogg': 'BBB' })
    const h = harness(fs, [409, 404])
    await h.q.start()
    await h.q.enqueue({ filePath: 'rec/a.ogg', metadata: META('a') })
    await h.q.enqueue({ filePath: 'rec/b.ogg', metadata: META('b') })
    await h.q.idle()
    expect(await h.q.pending()).toBe(0)
    expect(fs.exists('queue/rejected/a.ogg')).toBe(true)
    expect(fs.exists('queue/rejected/b.ogg')).toBe(true)
    expect(fs.exists('rec/a.ogg')).toBe(false)
  })

  it('index survives restart', async () => {
    const fs = memoryFs({ 'rec/a.ogg': 'AAA', 'rec/b.ogg': 'BBB' })
    const first = harness(fs, ['network', 'network'])
    await first.q.start()
    await first.q.enqueue({ filePath: 'rec/a.ogg', metadata: META('a') })
    await first.q.enqueue({ filePath: 'rec/b.ogg', metadata: META('b') })
    await first.q.idle()
    first.q.stop()
    expect(fs.exists('queue/index.json')).toBe(true)
    expect(fs.exists('queue/index.json.tmp')).toBe(false)

    const second = harness(fs, [])
    expect(await second.q.pending()).toBe(2)
    await second.q.start()
    await second.q.idle()
    expect(second.sent).toEqual(['a', 'b'])
    expect(await second.q.pending()).toBe(0)
  })
})
