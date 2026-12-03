import { memo } from 'preact/compat'
import { Mic, UserRound, Users, Briefcase, Tag } from 'lucide-react'
import type { SetupState } from '../lib/api'

const STEP_LABEL: Record<string, string> = {
  trigger: 'Começando',
  presidente: 'Presidência',
  tipo: 'Tipo da reunião',
  tipo_escolha: 'Tipo da reunião',
  cliente: 'Cliente',
  quantidade: 'Participantes',
  mic_presidente: 'Microfone da presidência',
  mic_participante: 'Identificação nos microfones',
  confirmar: 'Pronto para iniciar',
  done: 'Iniciando',
}

/** Live summary of the KBOX guided setup (shown beside the conversation). */
export const SetupPanel = memo(function SetupPanel({ setup }: { setup: SetupState }) {
  const pending = new Set(setup.pending)
  const value = (v: string | null | undefined, key: string) => v || (pending.has(key) ? 'Informar depois' : '—')
  const expected = setup.quantidade ?? 0
  return (
    <aside className="glass draft-panel setup-panel">
      <p className="eyebrow">Nova reunião · {STEP_LABEL[setup.step] ?? setup.step}</p>
      <div className="confirm-grid setup-grid">
        <div><small><Tag size={14} /> Tipo</small><strong>{value(setup.tipo_label, 'tipo') === '—' && pending.has('tipo') ? 'Automático' : value(setup.tipo_label, 'tipo')}</strong></div>
        <div><small><Briefcase size={14} /> Cliente</small><strong>{value(setup.cliente, 'cliente')}</strong></div>
        <div><small><UserRound size={14} /> Presidência</small><strong>{value(setup.presidente?.name, 'presidente')}</strong></div>
        <div><small><Users size={14} /> Participantes</small><strong>{expected ? `${setup.participants.length} de ${expected}` : '—'}</strong></div>
      </div>
      {setup.participants.length > 0 && (
        <ul className="setup-mics">
          {[...setup.participants].sort((a, b) => a.mic_number - b.mic_number).map((p) => (
            <li key={`${p.mic_number}-${p.name}`}>
              <span className="setup-mic-number"><Mic size={14} /> {p.mic_number}</span>
              <strong>{p.name}</strong>
              {p.role === 'presidente' && <small>presidência</small>}
            </li>
          ))}
        </ul>
      )}
      <p className="hint-text">Responda por voz. Diga “cancelar” para desistir.</p>
    </aside>
  )
})
