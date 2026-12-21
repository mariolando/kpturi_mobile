import { beforeEach, describe, expect, it } from 'vitest'
import { applyLevel, channelLabel, hubHintText, inputLabel, loadSeenHints, markHintSeen, sameInputs, shouldShowHubHint, stepMeter, toMeter } from '../externalMic'

describe('hub hint', () => {
  beforeEach(() => localStorage.clear())
  it('shows only for 2+ channels with the hub off, once per device', () => {
    const rx = { inputName: 'Receptor', channels: 4 }
    expect(shouldShowHubHint(rx, false, new Set())).toBe(true)
    expect(shouldShowHubHint(rx, true, new Set())).toBe(false)
    expect(shouldShowHubHint({ inputName: 'Fone', channels: 1 }, false, new Set())).toBe(false)
    markHintSeen('Receptor')
    expect(shouldShowHubHint(rx, false, loadSeenHints())).toBe(false)
    expect(shouldShowHubHint({ inputName: 'Outro', channels: 2 }, false, loadSeenHints())).toBe(true)
  })
  it('has the agreed text', () => {
    expect(hubHintText(4)).toBe('Receptor com 4 canais: ative o Hub de microfones para separar cada lapela')
  })
})

describe('labels', () => {
  it('marks the built-in mic and channel counts', () => {
    expect(inputLabel({ id: '1', name: 'x', channels: 1, builtin: true })).toEqual({ title: 'Microfone do aparelho', detail: 'embutido · 1 canal' })
    expect(inputLabel({ id: '2', name: 'Receptor', channels: 4 })).toEqual({ title: 'Receptor', detail: 'externo · 4 canais' })
    expect(channelLabel(0)).toBe('Canal 1')
  })
  it('compares input lists', () => {
    const a = [{ id: '1', name: 'a', channels: 1 }]
    expect(sameInputs(a, [{ ...a[0] }])).toBe(true)
    expect(sameInputs(a, [{ ...a[0], channels: 2 }])).toBe(false)
  })
})

describe('meters', () => {
  it('maps rms to 0..1', () => {
    expect(toMeter(0.1)).toBeCloseTo(0.4)
    expect(toMeter(1)).toBe(1)
  })
  it('rises fast, falls slowly, holds the peak', () => {
    const up = stepMeter(undefined, 0.2, 0)
    expect(up.level).toBeCloseTo(0.8)
    const down = stepMeter(up, 0, 100)
    expect(down.level).toBeLessThan(0.8)
    expect(down.level).toBeGreaterThan(0.4)
    expect(down.peak).toBeCloseTo(0.8)
    expect(stepMeter(down, 0, 2000).peak).toBeLessThan(0.8)
  })
  it('updates each channel independently', () => {
    const m = applyLevel(applyLevel([], 1, 0.1, 0), 0, 0.2, 0)
    expect(m[0].level).toBeCloseTo(0.8)
    expect(m[1].level).toBeCloseTo(0.4)
  })
})
