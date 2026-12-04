import { useEffect, useState } from 'preact/hooks'
import { BatteryCharging, Building2, CloudUpload, LogOut, Settings, Usb, X } from 'lucide-react'
import { currentOrg, me } from '../lib/auth'
import { backgroundActive, batteryUnrestricted } from '../lib/background'
import { KpturiRecorder } from '../plugins/kpturiRecorder'

/** Phone settings (the kiosk's KBOX admin dialog does not apply: the login already identifies the user). */
export function AppSettings({ organizationName, pending, running, onHub, onClose }: {
  organizationName: string
  pending: number
  running: boolean
  onHub: () => void
  onClose: () => void
}) {
  const user = me()
  const [unrestricted, setUnrestricted] = useState(true)
  useEffect(() => { void batteryUnrestricted().then(setUnrestricted) }, [])
  const fire = (name: string) => () => { onClose(); window.dispatchEvent(new Event(name)) }
  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Configurações" onClick={onClose}>
      <div className="sheet glass app-settings" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2><Settings size={20} /> Configurações</h2>
          <button type="button" className="icon-button" aria-label="Fechar" onClick={onClose}><X size={20} /></button>
        </div>
        <dl>
          <div><dt>Usuário</dt><dd>{user?.name}{user?.role === 'admin' ? ' · administrador' : ''}</dd></div>
          <div><dt>Organização</dt><dd>{organizationName || currentOrg() || '—'}</dd></div>
          <div><dt><CloudUpload size={16} /> Áudio aguardando envio</dt><dd>{pending ? `${pending} ${pending === 1 ? 'trecho' : 'trechos'}` : 'nada pendente'}</dd></div>
          <div><dt><BatteryCharging size={16} /> Segundo plano</dt><dd>{!backgroundActive() ? 'só com o app aberto' : unrestricted ? 'ativo, sem restrição' : 'ativo, bateria restrita'}</dd></div>
          <div><dt>Versão</dt><dd>{__APP_VERSION__}</dd></div>
        </dl>
        <p className="hint-text">As respostas por voz e os ajustes de escuta seguem o card “Assistente de voz” do portal.</p>
        <div className="app-settings-actions">
          <button type="button" onClick={() => { onClose(); onHub() }}><Usb size={18} /> Hub de microfones</button>
          {backgroundActive() && !unrestricted && (
            <button type="button" onClick={() => void KpturiRecorder.requestBatteryExemption()}><BatteryCharging size={18} /> Liberar bateria</button>
          )}
          {!running && user?.role === 'admin' && <button type="button" onClick={fire('app:change-org')}><Building2 size={18} /> Trocar organização</button>}
          {!running && <button type="button" className="danger" onClick={fire('app:logout')}><LogOut size={18} /> Sair da conta</button>}
        </div>
      </div>
    </div>
  )
}
