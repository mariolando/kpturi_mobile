import { authFetch } from './api'
import { getPhoneDeviceId } from './auth'
import { MobileHub } from './mobileHub'
import { connectedMicCount } from './micCount'
import { KpturiRecorder } from '../plugins/kpturiRecorder'

const ENABLED_KEY = 'kpturi.hubEnabled'
let instance: MobileHub | null = null
let phoneId = ''

/** The USB multichannel hub of this phone (null when switched off). */
export function mobileHub(): MobileHub | null {
  return hubEnabled() ? instance : null
}

/** How many mics this phone records with now (1 without a plugged USB interface). */
export async function phoneMicCount(): Promise<number> {
  const hub = mobileHub()
  if (!hub) return 1
  try {
    const { inputs } = await KpturiRecorder.listInputs()
    return connectedMicCount({ hubOn: true, configured: hub.channelConfig().length, inputs })
  } catch {
    return 1
  }
}

export function hubEnabled(): boolean {
  try { return localStorage.getItem(ENABLED_KEY) === '1' } catch { return false }
}

export function setHubEnabled(on: boolean): void {
  try { localStorage.setItem(ENABLED_KEY, on ? '1' : '0') } catch { /* private mode */ }
}

function micPath(micId: string) {
  return `/mobile/devices/${encodeURIComponent(phoneId)}/mics${micId ? `/${encodeURIComponent(micId)}` : ''}`
}

/** Creates the hub once the phone id is known (call at app start). */
export async function initHub(): Promise<MobileHub> {
  const id = await getPhoneDeviceId()
  if (instance && id === phoneId) return instance
  phoneId = id
  instance = new MobileHub({
    phoneId,
    registerMic: async (body) => {
      const res = await authFetch(micPath(''), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
    },
  })
  return instance
}

/** Renames a channel's mic here and on the server. */
export async function renameChannel(channel: number, name: string): Promise<void> {
  const hub = instance
  if (!hub) return
  const cfg = hub.channelConfig()
  cfg[channel] = { ...cfg[channel], name }
  hub.configure(cfg)
  const res = await authFetch(micPath(`ch${channel}`), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) })
  if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`)
}

export async function orgPeople(): Promise<Array<{ id: string; name: string }>> {
  const res = await authFetch('/mobile/users')
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

/** Who speaks on a channel (drives the speaker's name and voice biometrics). */
export async function setChannelOwner(channel: number, owner: { id: string; name: string } | null): Promise<void> {
  const hub = instance
  if (!hub) return
  const cfg = hub.channelConfig()
  cfg[channel] = { ...cfg[channel], ownerId: owner?.id ?? null, ownerName: owner?.name ?? '' }
  hub.configure(cfg)
  if (!owner) return
  const res = await authFetch(micPath(`ch${channel}`), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ owner_user_id: owner.id }) })
  if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`)
}
