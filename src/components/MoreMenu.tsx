import { useState } from 'preact/hooks'
import { Building2, LogOut, MoreHorizontal, Play, Settings, Square, X } from 'lucide-react'
import { me } from '../lib/auth'

/** Touch access, collapsed on purpose: the assistant is meant to be driven by voice. */
export function MoreMenu({
  running,
  onStart,
  onEnd,
  onSettings,
}: {
  running: boolean
  onStart: () => void
  onEnd: () => void
  onSettings: () => void
}) {
  const [open, setOpen] = useState(false)
  const run = (fn: () => void) => () => {
    setOpen(false)
    fn()
  }
  return (
    <div className={`more-menu ${open ? 'open' : ''}`}>
      {open && (
        <div className="more-menu-list glass" role="menu">
          {running ? (
            <button type="button" role="menuitem" className="danger" onClick={run(onEnd)}><Square size={18} /> Encerrar reunião</button>
          ) : (
            <button type="button" role="menuitem" onClick={run(onStart)}><Play size={18} /> Iniciar reunião</button>
          )}
          <button type="button" role="menuitem" onClick={run(onSettings)}><Settings size={18} /> Configurações</button>
          {!running && me()?.role === 'admin' && (
            <button type="button" role="menuitem" onClick={run(() => window.dispatchEvent(new Event('app:change-org')))}><Building2 size={18} /> Trocar organização</button>
          )}
          {!running && (
            <button type="button" role="menuitem" onClick={run(() => window.dispatchEvent(new Event('app:logout')))}><LogOut size={18} /> Sair</button>
          )}
        </div>
      )}
      <button type="button" className="more-menu-toggle" aria-expanded={open} aria-label="Mais opções" onClick={() => setOpen((o) => !o)}>
        {open ? <X size={20} /> : <MoreHorizontal size={20} />}
      </button>
    </div>
  )
}
