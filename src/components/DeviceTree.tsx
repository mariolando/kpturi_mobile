import { memo } from 'preact/compat'
import { useMemo } from 'preact/hooks'
import type { AssistantDevice } from '../lib/api'
import { deviceRowStatus, dotClass, groupHubDevices, isGhostDevice } from '../lib/devices'

/** Other devices of the organization (the hub's own mics are drawn by
 *  <HubMeters />). `variant="running"` filters by organization and shows
 *  recording rows highlighted. */
export const DeviceTree = memo(function DeviceTree({
  devices,
  hubDeviceId,
  variant,
  organizationId,
}: {
  devices: AssistantDevice[]
  hubDeviceId: string
  variant: 'home' | 'running'
  organizationId?: string | null
}) {
  const rows = useMemo(() => {
    const visible = devices.filter(
      (d) =>
        !isGhostDevice(d.name) &&
        (variant === 'home' || d.organization_id === organizationId || d.device_id.includes(':')),
    )
    return groupHubDevices(visible).filter((row) => row.device_id !== hubDeviceId)
  }, [devices, hubDeviceId, variant, organizationId])

  const running = variant === 'running'
  return (
    <>
      {rows.map((row) => {
        const st = deviceRowStatus(row)
        return (
          <div key={row.device_id}>
            <div className={`device-row static ${running && st.recording ? 'recording' : ''}`}>
              <span className={`dot ${dotClass(st)}`} />
              <span className="device-info">
                <strong>{row.name}</strong>
                <small>
                  {row.children.length
                    ? running
                      ? `Hub · ${row.children.length} mics`
                      : `Hub · ${row.children.length} ${row.children.length === 1 ? 'microfone' : 'microfones'}`
                    : running
                      ? row.location || 'Sem local'
                      : row.organization_name || row.location || 'Sem organização'}
                </small>
              </span>
            </div>
            {row.children.map((mic) => (
              <div key={mic.device_id} className={`device-row static child ${running && mic.recording ? 'recording' : ''}`}>
                <span className={`dot ${dotClass(mic)}`} />
                <span className="device-info">
                  <strong>{mic.name}</strong>
                  {running && <small>{mic.location || 'Sem local'}</small>}
                </span>
              </div>
            ))}
          </div>
        )
      })}
    </>
  )
})
