import { memo } from 'preact/compat'
import { Building2, Play, X } from 'lucide-react'
import type { AssistantDraft } from '../lib/api'

export const ConfirmDialog = memo(function ConfirmDialog({
  draft,
  tipoLabel,
  starting,
  onBack,
  onStart,
}: {
  draft: AssistantDraft
  tipoLabel: string
  starting: boolean
  onBack: () => void
  onStart: () => void
}) {
  return (
    <section className="confirm-overlay" role="dialog" aria-modal="true">
      <div className="confirm-card glass">
        <div className="confirm-head">
          <Building2 size={28} />
          <div>
            <p className="eyebrow">Confirmação final</p>
            <h2>{draft.title || 'Nova sessão'}</h2>
          </div>
        </div>
        <div className="confirm-grid">
          <div><small>Organização</small><strong>{draft.organization_name || 'Não informado'}</strong></div>
          <div><small>Tipo</small><strong>{tipoLabel || 'Não informado'}</strong></div>
          <div><small>Número</small><strong>{draft.session_number ?? 'Automático'}</strong></div>
          <div><small>Redator</small><strong>{draft.secretary_name || 'Não informado'}</strong></div>
          <div className="wide">
            <small>Convidados externos</small>
            <strong>{draft.remote_guests.length ? draft.remote_guests.map((g) => g.name).join(', ') : 'Nenhum'}</strong>
          </div>
        </div>
        <div className="confirm-actions">
          <button className="secondary" onClick={onBack}><X size={20} /> Corrigir</button>
          <button className="primary-action" disabled={starting} onClick={onStart}>
            <Play size={22} /> {starting ? 'Iniciando...' : 'Iniciar agora'}
          </button>
        </div>
      </div>
    </section>
  )
})
