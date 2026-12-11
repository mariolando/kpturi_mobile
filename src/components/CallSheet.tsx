import { useEffect, useState } from 'preact/hooks'
import { App as CapApp } from '@capacitor/app'
import { Phone, PhoneCall, PhoneOff, Settings, UserRound, X } from 'lucide-react'
import { callRecorder } from '../lib/meeting'
import type { CallUiState, Contact, StartResult } from '../lib/callRecording'
import { KpturiCall } from '../plugins/kpturiCall'

type View =
  | { kind: 'choose' }
  | { kind: 'accessibility'; contact: Contact }
  | { kind: 'offline'; contact: Contact }
  | { kind: 'message'; text: string }
  | { kind: 'call'; contact: Contact; state: CallUiState }

const STATE_TEXT: Record<CallUiState, string> = {
  dialing: 'Ligando…',
  recording: 'Gravando a ligação',
  finishing: 'Encerrando a gravação…',
  done: 'Ligação gravada. A transcrição aparece no portal.',
  'not-answered': 'Ligação não atendida; nada foi gravado.',
}

/** "Ligar e gravar" (Android apk build): pick a contact, dial, record until hang-up. */
export function CallSheet({ onClose }: { onClose: () => void }) {
  const [view, setView] = useState<View>({ kind: 'choose' })
  const [number, setNumber] = useState('')
  const [error, setError] = useState('')
  // Typing the number: the sheet moves to the top so the keyboard never covers the field.
  const [typing, setTyping] = useState(false)

  async function start(contact: Contact, retried = false): Promise<void> {
    setError('')
    let result: StartResult
    try {
      result = await callRecorder.start(contact, { state: (state) => setView({ kind: 'call', contact, state }) })
    } catch (err) {
      setView({ kind: 'choose' })
      setError(`Não consegui iniciar a ligação: ${err instanceof Error ? err.message : 'erro desconhecido'}`)
      return
    }
    if (result === 'needs-accessibility') setView({ kind: 'accessibility', contact })
    else if (result === 'needs-permission') {
      const { phone } = await KpturiCall.requestPhonePermission()
      if (phone === 'granted' && !retried) return start(contact, true)
      setView({ kind: 'message', text: 'Sem a permissão de telefone o app não consegue ligar. Libere em Configurações do Android → Apps → KPTURI Assistente → Permissões.' })
    } else if (result === 'in-call') setView({ kind: 'message', text: 'Você já está em uma ligação. Desligue e tente de novo.' })
    else if (result === 'no-org') setView({ kind: 'message', text: 'Escolha a organização antes de ligar.' })
    else if (result === 'session-failed') setView({ kind: 'offline', contact })
  }

  // Back from the Android accessibility screen: check again and go on.
  useEffect(() => {
    if (view.kind !== 'accessibility') return
    const contact = view.contact
    const sub = CapApp.addListener('resume', () => {
      void KpturiCall.status().then((s) => { if (s.accessibility) void start(contact) })
    })
    return () => { void sub.then((h) => h.remove()) }
  }, [view])

  async function pick(): Promise<void> {
    try {
      const contact = await callRecorder.pick()
      if (contact) await start(contact)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não consegui abrir os contatos')
    }
  }

  const inCall = view.kind === 'call' && (view.state === 'dialing' || view.state === 'recording' || view.state === 'finishing')
  return (
    <div className={`sheet-backdrop${typing && view.kind === 'choose' ? ' sheet-top' : ''}`} role="dialog" aria-modal="true" aria-label="Ligar e gravar">
      <div className="sheet glass mic-check">
        <div className="sheet-head">
          <h2><PhoneCall size={20} /> Ligar e gravar</h2>
          {!inCall && <button type="button" className="icon-button" aria-label="Fechar" onClick={onClose}><X size={20} /></button>}
        </div>

        {view.kind === 'choose' && (
          <>
            <div className="app-settings-actions">
              <button type="button" onClick={() => void pick()}><UserRound size={18} /> Escolher contato</button>
            </div>
            <label className="call-number">
              <span>ou digite o número</span>
              <input type="tel" inputMode="tel" autoComplete="tel" value={number} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)} onInput={(e) => setNumber(e.currentTarget.value)} />
            </label>
            <div className="app-settings-actions">
              <button type="button" disabled={!number.trim()} onClick={() => void start({ name: '', number: number.trim() })}><Phone size={18} /> Ligar e gravar</button>
            </div>
            <p className="hint-text">A ligação sai pelo discador normal e é gravada até alguém desligar. Depois aparece transcrita no portal.</p>
            {error && <p className="auth-error" role="alert">{error}</p>}
          </>
        )}

        {view.kind === 'accessibility' && (
          <>
            <p className="mic-check-big">Ative a gravação de ligações</p>
            <p className="hint-text">
              O Android só deixa gravar a ligação com a acessibilidade do KPTURI ligada. Toque em “Abrir configurações”, procure
              “Apps instalados” (ou “Serviços instalados”) → <strong>KPTURI Assistente</strong> → ativar. Depois volte para o app.
            </p>
            <p className="hint-text">
              Se a opção estiver cinza (“configuração restrita”, Android 13 ou mais novo): abra <strong>Configurações → Apps → KPTURI
              Assistente</strong>, toque nos <strong>⋮</strong> no canto e em “Permitir configurações restritas”. Depois volte e ative.
            </p>
            <div className="app-settings-actions">
              <button type="button" onClick={() => void KpturiCall.openAccessibilitySettings()}><Settings size={18} /> Abrir configurações</button>
            </div>
          </>
        )}

        {view.kind === 'offline' && (
          <>
            <p className="auth-error" role="alert">Não consegui criar a gravação (sem internet?).</p>
            <div className="app-settings-actions">
              <button type="button" onClick={() => { void KpturiCall.dialOnly({ number: view.contact.number }); onClose() }}><PhoneOff size={18} /> Ligar sem gravar</button>
              <button type="button" onClick={onClose}>Cancelar</button>
            </div>
          </>
        )}

        {view.kind === 'message' && <p className="hint-text">{view.text}</p>}

        {view.kind === 'call' && (
          <>
            <p className="mic-check-big">{view.contact.name || view.contact.number}</p>
            <p className="hint-text" role="status" aria-live="polite">{STATE_TEXT[view.state]}</p>
          </>
        )}
      </div>
    </div>
  )
}
