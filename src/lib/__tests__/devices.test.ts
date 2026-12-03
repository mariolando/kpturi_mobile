import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls: Array<{ path: string; init?: RequestInit }> = []
vi.mock('../api', () => ({
  authFetch: vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({ path, init })
    if (path.includes('pi-b')) return new Response('{"detail":"Dispositivo não encontrado"}', { status: 404 })
    return new Response('{}', { status: 201 })
  }),
}))

import { groupHubDevices, isMicEnabled, orgDevices, renameDevice, setMicEnabled } from '../devices'

const dev = (device_id: string, organization_id: string, extra = {}) => ({
  device_id, name: device_id, location: '', organization_id, online: true, recording: false, defect: false, ...extra,
})

beforeEach(() => { calls.length = 0 })

describe('devices', () => {
  it('lists org devices', () => {
    const list = orgDevices([dev('pi-a', 'org-1'), dev('pi-b', 'org-2'), dev('kbox', 'org-1'), dev('kbox:m1', 'org-1')], 'org-1')
    expect(groupHubDevices(list).map((r) => r.device_id)).toEqual(['pi-a', 'kbox'])
  })

  it('other org device hidden', () => {
    expect(orgDevices([dev('pi-b', 'org-2')], 'org-1')).toEqual([])
  })

  it('mute sends command', async () => {
    await setMicEnabled('pi-a', false)
    expect(calls[0].path).toBe('/devices/pi-a/commands')
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ command: 'set_mic_enabled', payload: { enabled: false } })
    expect(isMicEnabled('pi-a')).toBe(false)
    await setMicEnabled('pi-a', true)
    expect(isMicEnabled('pi-a')).toBe(true)
  })

  it('command on a device of another org fails and keeps the state', async () => {
    await expect(setMicEnabled('pi-b', false)).rejects.toThrow('Dispositivo não encontrado')
    expect(isMicEnabled('pi-b')).toBe(true)
  })

  it('rename uses the admin route', async () => {
    await renameDevice('pi-a', 'Mesa')
    expect(calls[0].path).toBe('/admin/devices/pi-a')
    expect(calls[0].init?.method).toBe('PUT')
  })
})
