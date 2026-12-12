import { useEffect, useState } from 'preact/hooks'
import { ExternalLink, FileText, Phone, RefreshCw, Share2, Users, X } from 'lucide-react'
import { documentActions, fetchMySessions, type DocKind, type MySession } from '../lib/mySessions'

const DOCS: Array<{ kind: DocKind; label: string }> = [
  { kind: 'ata', label: 'Ata' },
  { kind: 'inteiro_teor', label: 'Inteiro teor' },
]

function when(s: MySession): string {
  const iso = s.started_at || s.ended_at
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function statusText(s: MySession): string {
  if (s.status === 'active') return 'em andamento'
  if (s.ata || s.inteiro_teor) return 'documentos prontos'
  return s.status === 'ended' ? 'gerando documentos…' : 'rascunho'
}

/** "Minhas sessões": the user's sessions; open or share the ata and the inteiro teor (PDF). */
export function MySessionsSheet({ onClose }: { onClose: () => void }) {
  const [items, setItems] = useState<MySession[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [open, setOpen] = useState('')
  const [working, setWorking] = useState('')

  async function load(offset = 0): Promise<void> {
    setLoading(true)
    setError('')
    try {
      const page = await fetchMySessions(offset)
      setItems((prev) => (offset === 0 ? page.items : [...prev, ...page.items]))
      setTotal(page.total)
    } catch (err) {
      setError(`Não consegui carregar as sessões: ${err instanceof Error ? err.message : 'erro desconhecido'}`)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void load() }, [])

  async function act(s: MySession, kind: DocKind, action: 'open' | 'share'): Promise<void> {
    const doc = s[kind]
    if (!doc) return
    const key = `${s.session_id}:${kind}:${action}`
    setWorking(key)
    setError('')
    try {
      await documentActions[action](doc, kind, s.title, s.started_at || s.ended_at || null)
    } catch (err) {
      // Closing the share sheet without choosing an app is not an error.
      const msg = err instanceof Error ? err.message : ''
      if (!/cancel/i.test(msg)) setError(msg || 'Não consegui concluir a ação.')
    } finally {
      setWorking('')
    }
  }

  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Minhas sessões" onClick={onClose}>
      <div className="sheet glass my-sessions" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2><FileText size={20} /> Minhas sessões</h2>
          <button type="button" className="icon-button" aria-label="Fechar" onClick={onClose}><X size={20} /></button>
        </div>
        {error && <p className="auth-error" role="alert">{error}</p>}
        {!loading && items.length === 0 && !error && <p className="hint-text">Nenhuma sessão sua ainda.</p>}
        <ul className="active-sessions">
          {items.map((s) => (
            <li key={s.session_id} className={open === s.session_id ? 'open' : ''}>
              <button type="button" className="my-session-head" aria-expanded={open === s.session_id}
                onClick={() => setOpen((o) => (o === s.session_id ? '' : s.session_id))}>
                {s.origem === 'ligacao' ? <Phone size={18} /> : <Users size={18} />}
                <span>
                  <strong>{s.title || 'Sessão'}</strong>
                  <small>{[when(s), statusText(s)].filter(Boolean).join(' · ')}</small>
                </span>
              </button>
              {open === s.session_id && (
                <div className="my-session-docs">
                  {DOCS.map(({ kind, label }) => (
                    <div key={kind} className="my-session-doc">
                      <strong>{label}</strong>
                      {s[kind] ? (
                        <div className="my-session-actions">
                          <button type="button" disabled={!!working} onClick={() => void act(s, kind, 'open')}>
                            <ExternalLink size={18} /> {working === `${s.session_id}:${kind}:open` ? 'Abrindo…' : 'Abrir'}
                          </button>
                          <button type="button" className="primary" disabled={!!working} onClick={() => void act(s, kind, 'share')}>
                            <Share2 size={18} /> {working === `${s.session_id}:${kind}:share` ? 'Preparando…' : 'Compartilhar'}
                          </button>
                        </div>
                      ) : (
                        <small>{s.status === 'active' ? 'disponível ao encerrar' : 'ainda não gerado'}</small>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
        <div className="app-settings-actions">
          {items.length < total && (
            <button type="button" disabled={loading} onClick={() => void load(items.length)}>Carregar mais</button>
          )}
          <button type="button" disabled={loading} onClick={() => void load(0)}>
            <RefreshCw size={18} /> {loading ? 'Carregando…' : 'Atualizar'}
          </button>
        </div>
      </div>
    </div>
  )
}
