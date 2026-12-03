import { memo } from 'preact/compat'
import { Copy, Radio } from 'lucide-react'
import type { AssistantDevice, GuestLink } from '../lib/api'
import type { MicHub } from '../lib/micHub'
import { HubMeters } from './HubMeters'
import { DeviceTree } from './DeviceTree'
import { SessionTimer } from './SessionTimer'

export const RunningScreen = memo(function RunningScreen({
  title,
  startedAt,
  micHub,
  muted,
  hubDeviceId,
  devices,
  organizationId,
  guestLinks,
  onToggleCommand,
  onCopyLink,
}: {
  title: string
  startedAt: number
  micHub: MicHub | null
  muted: boolean
  hubDeviceId: string
  devices: AssistantDevice[]
  organizationId: string | null
  guestLinks: GuestLink[]
  onToggleCommand: () => void
  onCopyLink: (link: GuestLink) => void
}) {
  return (
    <section className="running-grid">
      <div className="glass running-hero">
        <p className="eyebrow"><span className="rec-dot" /> Sessão em andamento</p>
        <h1>{title || 'Sessão ativa'}</h1>
        <SessionTimer startedAt={startedAt} />
        <p className="hero-copy">Os microfones da organização já foram notificados pelo servidor KPTURI.</p>
        <p className="hint-text">Este celular está gravando a reunião, mesmo com a tela bloqueada. Para encerrar, diga “KPTURI, encerrar a sessão” ou use o menu ⋯.</p>
      </div>

      <div className="glass running-panel">
        <div className="panel-title">
          <Radio size={20} />
          <h2>Estado dos microfones</h2>
        </div>
        <div className="device-list running-list">
          <HubMeters hub={micHub} commandMuted={muted} onToggleCommand={onToggleCommand} />
          {/* This hub's own mics are already shown in full above (with
              capture/gain meters) — list only other devices here. */}
          <DeviceTree devices={devices} hubDeviceId={hubDeviceId} variant="running" organizationId={organizationId} />
        </div>

        {guestLinks.length > 0 && (
          <div className="guest-links">
            <p className="hint-text">Links dos convidados externos:</p>
            {guestLinks.map((link) => (
              <div key={link.id} className="guest-link-row">
                <span className="device-info">
                  <strong>{link.speaker_name}</strong>
                  <small>{link.link_url} · senha {link.password}</small>
                </span>
                <button type="button" aria-label="Copiar link" onClick={() => onCopyLink(link)}><Copy size={18} /></button>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  )
})
