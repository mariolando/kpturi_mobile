import { describe, expect, it } from 'vitest'
import { connectedMicCount } from '../micCount'

const phoneMic = { id: 'builtin', name: 'Microfone do aparelho', channels: 1 }
const usb4 = { id: 'usb', name: 'Interface USB', channels: 4 }

describe('connectedMicCount', () => {
  it('counts only the phone mic when the hub is off', () => {
    expect(connectedMicCount({ hubOn: false, configured: 4, inputs: [phoneMic, usb4] })).toBe(1)
  })

  it('counts only the phone mic when no USB interface is plugged in, whatever was saved', () => {
    expect(connectedMicCount({ hubOn: true, configured: 4, inputs: [phoneMic] })).toBe(1)
  })

  it('counts the configured channels the plugged interface really has', () => {
    expect(connectedMicCount({ hubOn: true, configured: 3, inputs: [phoneMic, usb4] })).toBe(3)
    expect(connectedMicCount({ hubOn: true, configured: 6, inputs: [phoneMic, usb4] })).toBe(4)
  })
})
