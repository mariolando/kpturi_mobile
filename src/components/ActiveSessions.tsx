import { Mic, Radio, X } from 'lucide-react'
import type { ActiveSession } from '../lib/meeting'

function since(iso?: string | null): string {
  if (!iso) return ''
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000))
  return min < 1 ? 'agora' : min < 60 ? `há ${min} min` : `há ${Math.floor(min / 60)} h ${min % 60} min`
}

/** Sessions running in the organization; the phone joins one as a mic. */
export function ActiveSessions({ sessions, busy, onJoin, onClose }: {
  sessions: ActiveSession[]
  busy: boolean
  onJoin: (s: ActiveSession) => void
  onClose: () => void
}) {
  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Sessões em andamento" onClick={onClose}>
      <div className="sheet glass" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2><Radio size={20} /> Sessões em andamento</h2>
          <button type="button" className="icon-button" aria-label="Fechar" onClick={onClose}><X size={20} /></button>
        </div>
        {sessions.length === 0 && <p className="hint-text">Nenhuma sessão em andamento na sua organização.</p>}
        <ul className="active-sessions">
          {sessions.map((s) => (
            <li key={s.session_id}>
              <div>
                <strong>{s.title}</strong>
                <small>{[s.created_by_name && `por ${s.created_by_name}`, since(s.started_at)].filter(Boolean).join(' · ')}</small>
              </div>
              <button type="button" className="join-button" disabled={busy} onClick={() => onJoin(s)}>
                <Mic size={18} /> Entrar como microfone
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
