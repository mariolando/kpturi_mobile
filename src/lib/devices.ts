import { authFetch, type AssistantDevice } from './api'

// Linux/PulseAudio monitor sources (speaker taps) leaked into the registry
// before the hub filtered them; hide any leftovers from these lists.
export const isGhostDevice = (name: string) => /^\s*monitor\b/i.test(name)

export type DeviceRow = AssistantDevice & { children: AssistantDevice[] }

/** Child hub mics have device_id "hub:mic". Group them under their hub so the
 *  panel shows the physical machine once instead of every mic as a standalone
 *  device. A synthetic hub row is created when the parent isn't in the list. */
export function groupHubDevices(devices: AssistantDevice[]): DeviceRow[] {
  const rows: DeviceRow[] = []
  const byId = new Map<string, DeviceRow>()
  for (const d of devices) {
    const idx = d.device_id.indexOf(':')
    if (idx === -1) {
      // If a child was seen first, a synthetic hub row already exists —
      // merge the real parent into it instead of duplicating the row.
      const existing = byId.get(d.device_id)
      if (existing) {
        Object.assign(existing, d)
        continue
      }
      const row: DeviceRow = { ...d, children: [] }
      byId.set(d.device_id, row)
      rows.push(row)
      continue
    }
    const parentId = d.device_id.slice(0, idx)
    let hub = byId.get(parentId)
    if (!hub) {
      hub = { ...d, device_id: parentId, name: parentId, children: [] }
      byId.set(parentId, hub)
      rows.push(hub)
    }
    hub.children.push(d)
  }
  return rows
}

export function deviceRowStatus(row: DeviceRow): { online: boolean; recording: boolean; defect: boolean } {
  const kids = row.children
  return {
    online: row.online || kids.some((c) => c.online),
    recording: row.recording || kids.some((c) => c.recording),
    defect: row.defect || kids.some((c) => c.defect),
  }
}

export const dotClass = (d: { defect: boolean; recording: boolean; online: boolean }) =>
  d.defect ? 'error' : d.recording ? 'recording' : d.online ? 'online' : 'offline'

// ── Control of the organization's mics from the phone ──────────────────────────

/** Devices of one organization (other organizations never show up). */
export function orgDevices(devices: AssistantDevice[], organizationId: string | null): AssistantDevice[] {
  return devices.filter((d) => !isGhostDevice(d.name) && (!organizationId || d.organization_id === organizationId))
}

const micEnabled = new Map<string, boolean>()
const listeners = new Set<() => void>()

export function isMicEnabled(deviceId: string): boolean {
  return micEnabled.get(deviceId) ?? true
}

export function onMicStateChange(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

async function ok(res: Response): Promise<void> {
  if (res.ok) return
  const body = await res.json().catch(() => null)
  throw new Error(typeof body?.detail === 'string' ? body.detail : `HTTP ${res.status}`)
}

/** Mute/unmute a Pi, the kiosk hub or another phone (same command as the portal). */
export async function setMicEnabled(deviceId: string, enabled: boolean): Promise<void> {
  await ok(await authFetch(`/devices/${encodeURIComponent(deviceId)}/commands`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ command: 'set_mic_enabled', payload: { enabled } }),
  }))
  micEnabled.set(deviceId, enabled)
  listeners.forEach((cb) => cb())
}

/** Admin only (same rule as the portal). */
export async function renameDevice(deviceId: string, name: string): Promise<void> {
  await ok(await authFetch(`/admin/devices/${encodeURIComponent(deviceId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  }))
}
