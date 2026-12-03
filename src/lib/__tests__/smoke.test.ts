import { describe, expect, it } from 'vitest'
import { matchLocalIntent } from '../localIntents'

describe('smoke', () => {
  it('recognizes the local start command', () => {
    expect(matchLocalIntent('iniciar')?.intent).toBe('start')
  })
})
