import { useEffect, useState } from 'preact/hooks'
import { BatteryCharging, Building2, CloudUpload, LogOut, Settings, Usb, X } from 'lucide-react'
import { currentDb, currentOrg, me } from '../lib/auth'
import { backgroundActive, batteryUnrestricted } from '../lib/background'
import { KpturiRecorder } from '../plugins/kpturiRecorder'
import { callRecordingAvailable } from '../lib/callRecording'
import { CALL_SPEAKER_KEY, callSpeaker } from '../lib/meeting'
import { MIC_SETTINGS_EVENT } from '../lib/assistantMic'
import { assistantMicSetting, meetingMicSetting, setAssistantMicSetting, setMeetingMicSetting, type AssistantMicSetting, type MeetingMicSetting } from '../lib/micRouting'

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
  const [speaker, setSpeaker] = useState(callSpeaker)
  const toggleSpeaker = (on: boolean) => {
    setSpeaker(on)
    try { localStorage.setItem(CALL_SPEAKER_KEY, on ? '1' : '0') } catch { /* private storage off: keeps the default */ }
  }
  const [meetingMic, setMeetingMic] = useState<MeetingMicSetting>(meetingMicSetting)
  const [assistantMic, setAssistantMic] = useState<AssistantMicSetting>(assistantMicSetting)
  const pickMeeting = (v: MeetingMicSetting) => { setMeetingMic(v); setMeetingMicSetting(v) }
  const pickAssistant = (v: AssistantMicSetting) => {
    setAssistantMic(v)
    setAssistantMicSetting(v)
    window.dispatchEvent(new Event(MIC_SETTINGS_EVENT))
  }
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
          <div><dt>Banco</dt><dd>{currentDb().name}</dd></div>
          <div><dt>Organização</dt><dd>{organizationName || currentOrg() || '—'}</dd></div>
          <div><dt><CloudUpload size={16} /> Áudio aguardando envio</dt><dd>{pending ? `${pending} ${pending === 1 ? 'trecho' : 'trechos'}` : 'nada pendente'}</dd></div>
          <div><dt><BatteryCharging size={16} /> Segundo plano</dt><dd>{!backgroundActive() ? 'só com o app aberto' : unrestricted ? 'ativo, sem restrição' : 'ativo, bateria restrita'}</dd></div>
          <div><dt>Versão</dt><dd>{__APP_VERSION__}</dd></div>
        </dl>
        {callRecordingAvailable() && (
          <label className="hub-switch">
            <input type="checkbox" checked={speaker} onChange={(e) => toggleSpeaker(e.currentTarget.checked)} />
            <span>Viva-voz automático nas ligações gravadas</span>
          </label>
        )}
        <fieldset className="mic-settings">
          <legend>Microfones</legend>
          <p className="hint-text">Gravar reuniões por:</p>
          <label className="hub-switch"><input type="radio" name="mic-meeting" checked={meetingMic === 'auto'} onChange={() => pickMeeting('auto')} /><span>Automático (externo quando plugado)</span></label>
          <label className="hub-switch"><input type="radio" name="mic-meeting" checked={meetingMic === 'phone'} onChange={() => pickMeeting('phone')} /><span>Sempre o microfone do celular</span></label>
          <p className="hint-text">Vale a partir da próxima reunião.</p>
          <p className="hint-text">Assistente de voz ouve por:</p>
          <label className="hub-switch"><input type="radio" name="mic-assistant" checked={assistantMic === 'phone'} onChange={() => pickAssistant('phone')} /><span>Microfone do celular</span></label>
          <label className="hub-switch"><input type="radio" name="mic-assistant" checked={assistantMic === 'external'} onChange={() => pickAssistant('external')} /><span>Microfone externo (quando plugado)</span></label>
          <p className="hint-text">Com o externo, o assistente precisa de internet (não usa o reconhecimento offline).</p>
        </fieldset>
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
