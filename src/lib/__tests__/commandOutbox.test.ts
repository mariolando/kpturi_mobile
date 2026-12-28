import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CommandOutbox } from '../commandOutbox'

beforeEach(() => localStorage.clear())

describe('commandOutbox', () => {
  it('outbox sends end after reconnect', async () => {
    const results: Array<number | 'network'> = ['network', 200]
    const send = vi.fn(async () => {
      const r = results.shift()!
      if (r === 'network') throw new TypeError('offline')
      return new Response('{}', { status: r })
    })
    const timers: Array<() => void> = []
    const box = new CommandOutbox({ send, setTimer: (fn) => { timers.push(fn); return 1 }, clearTimer: () => undefined })
    await box.push({ kind: 'end', session_id: 's1', at: '2026-12-03T10:00:00Z' })
    expect(box.pending()).toBe(1)
    // Survives a restart before the network comes back.
    const again = new CommandOutbox({ send, setTimer: (fn) => { timers.push(fn); return 1 }, clearTimer: () => undefined })
    expect(again.pending()).toBe(1)
    await again.flush()
    expect(send).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenLastCalledWith({ kind: 'end', session_id: 's1', at: '2026-12-03T10:00:00Z' })
    expect(again.pending()).toBe(0)
  })

  it('drops a command the server refuses (4xx other than 401/408/429)', async () => {
    const send = vi.fn(async () => new Response('{"detail":"Só quem criou a sessão pode encerrar"}', { status: 403 }))
    const box = new CommandOutbox({ send, setTimer: () => 1, clearTimer: () => undefined })
    await box.push({ kind: 'end', session_id: 's1', at: 'x' })
    expect(box.pending()).toBe(0)
  })

  it('preserves answered=false across restart', async () => {
    const results: Array<number | 'network'> = ['network', 200]
    const send = vi.fn(async () => {
      const r = results.shift()!
      if (r === 'network') throw new TypeError('offline')
      return new Response('{}', { status: r })
    })
    const box = new CommandOutbox({ send, setTimer: () => 1, clearTimer: () => undefined })
    await box.push({ kind: 'end', session_id: 'call-1', at: '2026-12-28T16:00:00Z', answered: false })
    const again = new CommandOutbox({ send, setTimer: () => 1, clearTimer: () => undefined })
    await again.flush()
    expect(send).toHaveBeenLastCalledWith({ kind: 'end', session_id: 'call-1', at: '2026-12-28T16:00:00Z', answered: false })
    expect(again.pending()).toBe(0)
  })
})
