import { describe, expect, it } from 'vitest'
import { assistantSource, externalInputId, meetingUsesExternal } from '../micRouting'

describe('micRouting', () => {
  it('meeting uses external only in auto with an external input', () => {
    expect(meetingUsesExternal('auto', true)).toBe(true)
    expect(meetingUsesExternal('auto', false)).toBe(false)
    expect(meetingUsesExternal('phone', true)).toBe(false)
  })
  it('assistant source decisions', () => {
    const base = { setting: 'external' as const, externalInputId: '7', meetingActive: false, native: true }
    expect(assistantSource(base)).toBe('native-external')
    expect(assistantSource({ ...base, setting: 'phone' })).toBe('web')
    expect(assistantSource({ ...base, externalInputId: null })).toBe('web')
    expect(assistantSource({ ...base, meetingActive: true })).toBe('web')
    expect(assistantSource({ ...base, native: false })).toBe('web')
  })
  it('picks the first non built-in input', () => {
    expect(externalInputId([{ id: '1', builtin: true }, { id: '2' }])).toBe('2')
    expect(externalInputId([{ id: '1', builtin: true }])).toBeNull()
  })
})
