import { memo } from 'preact/compat'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { Mic, MicOff, Pencil } from 'lucide-react'
import type { AssistantDevice } from '../lib/api'
import { me } from '../lib/auth'
import { deviceRowStatus, dotClass, groupHubDevices, isGhostDevice, isMicEnabled, onMicStateChange, renameDevice, setMicEnabled } from '../lib/devices'

/** Mute/unmute (everyone) and rename (admin, like the portal) a mic of the organization. */
function MicControls({ device, onError }: { device: AssistantDevice; onError: (message: string) => void }) {
  const enabled = isMicEnabled(device.device_id)
  const fail = (e: unknown) => onError(e instanceof Error ? e.message : 'Não foi possível enviar o comando.')
  const rename = () => {
    const name = window.prompt('Novo nome do microfone', device.name)?.trim()
    if (name && name !== device.name) renameDevice(device.device_id, name).catch(fail)
  }
  return (
    <span className="device-controls">
      {me()?.role === 'admin' && (
        <button type="button" aria-label={`Renomear ${device.name}`} onClick={rename}><Pencil size={18} /></button>
      )}
      <button
        type="button"
        className={enabled ? '' : 'muted'}
        aria-label={enabled ? `Mutar ${device.name}` : `Ligar ${device.name}`}
        onClick={() => setMicEnabled(device.device_id, !enabled).catch(fail)}
      >
        {enabled ? <Mic size={18} /> : <MicOff size={18} />}
      </button>
    </span>
  )
}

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

  const [, refresh] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => onMicStateChange(() => refresh((n) => n + 1)), [])
  const running = variant === 'running'
  return (
    <>
      {error && <p className="auth-error" role="alert" onClick={() => setError('')}>{error}</p>}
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
              {!row.children.length && <MicControls device={row} onError={setError} />}
            </div>
            {row.children.map((mic) => (
              <div key={mic.device_id} className={`device-row static child ${running && mic.recording ? 'recording' : ''}`}>
                <span className={`dot ${dotClass(mic)}`} />
                <span className="device-info">
                  <strong>{mic.name}</strong>
                  {running && <small>{mic.location || 'Sem local'}</small>}
                </span>
                <MicControls device={mic} onError={setError} />
              </div>
            ))}
          </div>
        )
      })}
    </>
  )
})
