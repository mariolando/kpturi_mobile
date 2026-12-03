import type { AssistantDevice } from './api'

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
