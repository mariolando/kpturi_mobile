import { useEffect, useState } from 'preact/hooks'
import { Building2, LogOut } from 'lucide-react'
import { kpturiApi, type AssistantOrganization } from '../lib/api'

/** Admin only: which organization this phone works in. */
export function OrgPicker({ current, onPick, onLogout }: { current: string | null; onPick: (id: string) => void; onLogout?: () => void }) {
  const [orgs, setOrgs] = useState<AssistantOrganization[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    kpturiApi.assistantContext()
      .then((ctx) => setOrgs(ctx.organizations))
      .catch((err) => setError(err instanceof Error ? err.message : 'Não foi possível carregar as organizações.'))
  }, [])

  return (
    <main className="auth-shell">
      <div className="auth-card">
        <h1>Organização</h1>
        <p className="auth-sub">Escolha com qual organização trabalhar.</p>
        {error && <p className="auth-error" role="alert">{error}</p>}
        {!orgs && !error && <p className="auth-sub">Carregando…</p>}
        <div className="org-list">
          {orgs?.map((o) => (
            <button key={o.id} type="button" className={o.id === current ? 'org-item active' : 'org-item'} onClick={() => onPick(o.id)}>
              <Building2 size={20} /> <span>{o.name}</span>
            </button>
          ))}
        </div>
        {onLogout && <button className="auth-link" type="button" onClick={onLogout}><LogOut size={16} /> Sair</button>}
      </div>
    </main>
  )
}
