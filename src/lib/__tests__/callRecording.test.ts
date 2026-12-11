import { describe, expect, it, vi } from 'vitest'
import { createCallRecorder, type CallDeps, type CallUiState } from '../callRecording'

function deps(over: Partial<CallDeps> = {}) {
  let onState: ((e: { state: 'active' | 'ended' | 'timeout' }) => void) | null = null
  const d: CallDeps = {
    call: {
      status: vi.fn(async () => ({ accessibility: true, phone: 'granted' as const, inCall: false })),
      pickContact: vi.fn(async () => ({ name: 'Maria', number: '11999990000' })),
      dial: vi.fn(async () => undefined),
      addListener: vi.fn(async (_e: string, cb: any) => { onState = cb; return { remove: async () => { onState = null } } }) as any,
    },
    startSession: vi.fn(async () => 's1'),
    meeting: {
      begin: vi.fn(async () => ({ channels: 1, inputName: 'Microfone' })),
      end: vi.fn(async () => ({ queued: false })),
    },
    org: () => 'org-1',
    speaker: () => false,
    ...over,
  }
  return { d, emit: (state: 'active' | 'ended' | 'timeout', answered?: boolean) => onState?.({ state, answered }) }
}

describe('callRecording', () => {
  it('accessibility off → needs-accessibility, nothing created', async () => {
    const { d } = deps()
    ;(d.call.status as any).mockResolvedValue({ accessibility: false, phone: 'granted' })
    const r = await createCallRecorder(d).start({ name: 'Maria', number: '1' }, { state: () => undefined })
    expect(r).toBe('needs-accessibility')
    expect(d.startSession).not.toHaveBeenCalled()
  })

  it('phone permission missing → needs-permission', async () => {
    const { d } = deps()
    ;(d.call.status as any).mockResolvedValue({ accessibility: true, phone: 'prompt' })
    expect(await createCallRecorder(d).start({ name: 'Maria', number: '1' }, { state: () => undefined })).toBe('needs-permission')
  })

  it('no organization → no-org', async () => {
    const { d } = deps({ org: () => null })
    expect(await createCallRecorder(d).start({ name: 'Maria', number: '1' }, { state: () => undefined })).toBe('no-org')
    expect(d.startSession).not.toHaveBeenCalled()
  })

  it('session cannot be created → session-failed, no dial', async () => {
    const { d } = deps({ startSession: vi.fn(async () => { throw new Error('offline') }) })
    expect(await createCallRecorder(d).start({ name: 'Maria', number: '1' }, { state: () => undefined })).toBe('session-failed')
    expect(d.call.dial).not.toHaveBeenCalled()
  })

  it('happy path: records from dial to hang-up, then ends the session', async () => {
    const { d, emit } = deps({ speaker: () => true })
    const states: CallUiState[] = []
    const r = await createCallRecorder(d).start({ name: 'Maria', number: '11999990000' }, { state: (s) => states.push(s) })
    expect(r).toBe('started')
    expect(d.startSession).toHaveBeenCalledWith('Ligação com Maria', 'Maria')
    expect(d.meeting.begin).toHaveBeenCalledWith('s1', expect.objectContaining({ callMode: true }))
    expect(d.call.dial).toHaveBeenCalledWith({ number: '11999990000', speaker: true })
    emit('active')
    emit('ended', true)
    await vi.waitFor(() => expect(states).toEqual(['dialing', 'recording', 'finishing', 'done']))
    expect(d.meeting.end).toHaveBeenCalledWith('s1', { answered: true })
  })

  it('not answered within the limit → session ended, not-answered', async () => {
    const { d, emit } = deps()
    const states: CallUiState[] = []
    await createCallRecorder(d).start({ name: 'Maria', number: '1' }, { state: (s) => states.push(s) })
    emit('timeout')
    await vi.waitFor(() => expect(states.at(-1)).toBe('not-answered'))
    expect(d.meeting.end).toHaveBeenCalledWith('s1', { answered: false })
  })

  it('hung up without being answered (call log duration 0) → not-answered, server told', async () => {
    const { d, emit } = deps()
    const states: CallUiState[] = []
    await createCallRecorder(d).start({ name: 'Maria', number: '1' }, { state: (s) => states.push(s) })
    emit('active')
    emit('ended', false)
    await vi.waitFor(() => expect(states.at(-1)).toBe('not-answered'))
    expect(d.meeting.end).toHaveBeenCalledWith('s1', { answered: false })
  })

  it('already on another call → in-call, nothing created', async () => {
    const { d } = deps()
    ;(d.call.status as any).mockResolvedValue({ accessibility: true, phone: 'granted', inCall: true })
    expect(await createCallRecorder(d).start({ name: 'Maria', number: '1' }, { state: () => undefined })).toBe('in-call')
    expect(d.startSession).not.toHaveBeenCalled()
  })

  it('a second start while one is running creates nothing (resume fired twice)', async () => {
    const { d } = deps()
    const rec = createCallRecorder(d)
    const [a, b] = await Promise.all([
      rec.start({ name: 'Maria', number: '1' }, { state: () => undefined }),
      rec.start({ name: 'Maria', number: '1' }, { state: () => undefined }),
    ])
    expect([a, b].sort()).toEqual(['busy', 'started'])
    expect(d.startSession).toHaveBeenCalledTimes(1)
  })

  it('contact without a name → number in the title', async () => {
    const { d } = deps()
    await createCallRecorder(d).start({ name: '', number: '11999990000' }, { state: () => undefined })
    expect(d.startSession).toHaveBeenCalledWith('Ligação com 11999990000', '11999990000')
  })

  it('picker cancelled → null', async () => {
    const { d } = deps()
    ;(d.call.pickContact as any).mockResolvedValue({ cancelled: true })
    expect(await createCallRecorder(d).pick()).toBeNull()
  })
})
