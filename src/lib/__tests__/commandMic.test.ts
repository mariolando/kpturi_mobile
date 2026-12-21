import { describe, expect, it } from 'vitest'
import { pickExternalWebMic } from '../commandMic'

const dev = (deviceId: string, label: string, kind: MediaDeviceKind = 'audioinput') => ({ deviceId, label, kind, groupId: '' }) as MediaDeviceInfo

describe('pickExternalWebMic', () => {
  it('prefers the USB receiver, then a wired headset', () => {
    const list = [dev('default', 'Default'), dev('a', 'Speakerphone'), dev('b', 'Headset earpiece'), dev('c', 'USB audio')]
    expect(pickExternalWebMic(list)).toBe('c')
    expect(pickExternalWebMic([dev('default', 'Default'), dev('w', 'Wired headset')])).toBe('w')
  })

  it('no external mic (or only outputs / phone mics) → none', () => {
    expect(pickExternalWebMic([dev('default', 'Default'), dev('a', 'Speakerphone'), dev('b', 'Headset earpiece')])).toBeUndefined()
    expect(pickExternalWebMic([dev('o', 'USB audio', 'audiooutput')])).toBeUndefined()
    expect(pickExternalWebMic([])).toBeUndefined()
  })
})
