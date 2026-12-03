import { memo } from 'preact/compat'
import { useMemo, useState } from 'preact/hooks'
import { ExternalLink, PenLine, Trash2, UserPlus } from 'lucide-react'
import type { AssistantContext, AssistantDraft } from '../lib/api'

export const DraftPanel = memo(function DraftPanel({
  draft,
  context,
  missingFields,
  onPatch,
  onReview,
}: {
  draft: AssistantDraft
  context: AssistantContext | null
  missingFields: string[]
  onPatch: (patch: Partial<AssistantDraft>) => void
  onReview: () => void
}) {
  const [guestName, setGuestName] = useState('')
  const [guestEmail, setGuestEmail] = useState('')

  const selectedOrg = useMemo(
    () => context?.organizations.find((o) => o.id === draft.organization_id) ?? null,
    [context, draft.organization_id],
  )

  const canConfirm = Boolean(
    draft.title &&
      draft.organization_id &&
      (!draft.has_external_guests || draft.remote_guests.length > 0),
  )
  const displayedMissing = missingFields.length
    ? missingFields
    : ([
        !draft.title && 'título',
        !draft.organization_id && 'organização',
        draft.has_external_guests && !draft.remote_guests.length && 'convidados externos',
      ].filter(Boolean) as string[])

  function selectOrganization(id: string) {
    const org = context?.organizations.find((o) => o.id === id)
    onPatch({
      organization_id: id || null,
      organization_name: org?.name ?? '',
      // Sem tipo = automático: o servidor detecta pela fala. Só mantém o tipo
      // se o operador já escolheu um que vale para a nova organização.
      tipo: org?.tipos.some((t) => t.value === draft.tipo) ? draft.tipo : null,
    })
  }

  function addGuest() {
    if (!guestName.trim()) return
    onPatch({
      has_external_guests: true,
      remote_guests: [...draft.remote_guests, { name: guestName.trim(), email: guestEmail.trim() }],
    })
    setGuestName('')
    setGuestEmail('')
  }

  return (
    <aside className="glass draft-panel">
      <div className="panel-title">
        <PenLine size={20} />
        <h2>Resumo da sessão</h2>
      </div>

      <div className="draft-fields">
        <label>
          Organização
          <select value={draft.organization_id ?? ''} onChange={(e) => selectOrganization(e.currentTarget.value)}>
            <option value="">Selecione</option>
            {(context?.organizations ?? []).map((org) => (
              <option key={org.id} value={org.id}>{org.name}</option>
            ))}
          </select>
        </label>
        <label>
          Título
          <input value={draft.title} onInput={(e) => onPatch({ title: e.currentTarget.value })} placeholder="Ex.: Sessão Ordinária 42" enterKeyHint="next" autoCapitalize="sentences" />
        </label>
        <div className="draft-row">
          <label>
            Tipo da sessão
            <select
              value={draft.tipo ?? ''}
              onChange={(e) => onPatch({ tipo: e.currentTarget.value || null })}
              disabled={!selectedOrg}
            >
              <option value="">Automático (detectar pela fala)</option>
              {(selectedOrg?.tipos ?? []).map((t) => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </select>
          </label>
          <label>
            Número (opcional)
            <input
              type="number"
              min={1}
              value={draft.session_number ?? ''}
              onInput={(e) => onPatch({ session_number: e.currentTarget.value ? Number(e.currentTarget.value) : null })}
              placeholder="Automático"
              inputMode="numeric"
            />
          </label>
        </div>
        <div className="draft-row">
          <label>
            Redator / Secretário (opcional)
            <input value={draft.secretary_name} onInput={(e) => onPatch({ secretary_name: e.currentTarget.value })} placeholder="Nome do redator" enterKeyHint="next" autoCapitalize="words" />
          </label>
          <label>
            CPF do redator (opcional)
            <input value={draft.secretary_cpf} onInput={(e) => onPatch({ secretary_cpf: e.currentTarget.value })} placeholder="000.000.000-00" inputMode="numeric" enterKeyHint="next" />
          </label>
        </div>
      </div>

      <div className="selection-box">
        <div className="panel-title small">
          <ExternalLink size={18} />
          <h2>Convidados externos</h2>
        </div>
        <p className="hint-text">
          Cada convidado recebe um link com senha para participar pelo navegador, como no painel principal.
        </p>
        <div className="guest-list">
          {draft.remote_guests.map((guest, index) => (
            <div key={`${guest.name}-${index}`} className="guest-row">
              <span className="device-info">
                <strong>{guest.name}</strong>
                <small>{guest.email || 'Sem e-mail'}</small>
              </span>
              <button
                type="button"
                aria-label={`Remover ${guest.name}`}
                onClick={() => onPatch({ remote_guests: draft.remote_guests.filter((_, i) => i !== index) })}
              >
                <Trash2 size={18} />
              </button>
            </div>
          ))}
        </div>
        <div className="guest-add">
          <input value={guestName} onInput={(e) => setGuestName(e.currentTarget.value)} placeholder="Nome do convidado" enterKeyHint="next" autoCapitalize="words" />
          <input value={guestEmail} onInput={(e) => setGuestEmail(e.currentTarget.value)} placeholder="E-mail (opcional)" type="email" inputMode="email" autoCapitalize="none" enterKeyHint="done" />
          <button type="button" onClick={addGuest} aria-label="Adicionar convidado"><UserPlus size={20} /></button>
        </div>
      </div>

      <button className="launch" disabled={!canConfirm} onClick={onReview}>
        {canConfirm ? 'Revisar e iniciar' : `Faltam: ${displayedMissing.join(', ')}`}
      </button>
    </aside>
  )
})
