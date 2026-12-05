import { Briefcase, Mic, Pencil, Play, Tag, UserRound, Users } from 'lucide-react'
import type { SetupState } from '../lib/api'

/**
 * Everything was collected: show the summary with a big "Iniciar" instead of
 * asking "Posso iniciar?" again. Saying "iniciar" still works.
 * Same component in the totem and in the mobile app.
 */
export function ReadyModal({ setup, busy, onStart, onFix }: {
  setup: SetupState
  busy: boolean
  onStart: () => void
  onFix: () => void
}) {
  const shared = Boolean(setup.shared_mic)
  const people = [...setup.participants].sort((a, b) => a.mic_number - b.mic_number)
  return (
    <div className="ready-backdrop" role="dialog" aria-modal="true" aria-label="Tudo pronto para iniciar">
      <div className="ready-card glass">
        <p className="eyebrow">Tudo pronto</p>
        <h2>Iniciar a reunião?</h2>
        <div className="confirm-grid ready-grid">
          <div><small><Tag size={14} /> Tipo</small><strong>{setup.tipo_label || 'Automático'}</strong></div>
          {setup.cliente && <div><small><Briefcase size={14} /> Cliente</small><strong>{setup.cliente}</strong></div>}
          <div><small><UserRound size={14} /> Presidência</small><strong>{setup.presidente?.name || 'Informar depois'}</strong></div>
          <div><small><Users size={14} /> Participantes</small><strong>{setup.quantidade ?? people.length}</strong></div>
        </div>
        {people.length > 0 && (
          <ul className="setup-mics ready-people">
            {people.map((p, i) => (
              <li key={`${i}-${p.name}`}>
                {!shared && <span className="setup-mic-number"><Mic size={14} /> {p.mic_number}</span>}
                <strong>{p.name}</strong>
                {p.role === 'presidente' && <small>presidência</small>}
              </li>
            ))}
          </ul>
        )}
        {shared && <p className="hint-text">Mais pessoas que microfones: as vozes serão separadas pela fala.</p>}
        <div className="ready-actions">
          <button type="button" className="ready-fix" onClick={onFix} disabled={busy}><Pencil size={18} /> Corrigir</button>
          <button type="button" className="ready-start" onClick={onStart} disabled={busy}><Play size={20} /> {busy ? 'Iniciando…' : 'Iniciar'}</button>
        </div>
      </div>
    </div>
  )
}
