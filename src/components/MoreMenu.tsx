import { useState } from 'preact/hooks'
import { AudioLines, Building2, DoorOpen, FileText, LogOut, MoreHorizontal, PhoneCall, Play, Radio, Settings, Square, Usb, X } from 'lucide-react'
import { me } from '../lib/auth'

/** Touch access, collapsed on purpose: the assistant is meant to be driven by voice. */
export function MoreMenu({
  running,
  canEnd = true,
  onStart,
  onEnd,
  onLeave,
  onJoin,
  onHub,
  onMicCheck,
  onCall,
  onSessions,
  onSettings,
}: {
  running: boolean
  canEnd?: boolean
  onStart: () => void
  onEnd: () => void
  onLeave?: () => void
  onJoin?: () => void
  onHub?: () => void
  onMicCheck?: () => void
  /** "Ligar e gravar" (Android apk build only). */
  onCall?: () => void
  /** "Minhas sessões": atas and inteiro teor to open or share. */
  onSessions?: () => void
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
            <>
              {canEnd && <button type="button" role="menuitem" className="danger" onClick={run(onEnd)}><Square size={18} /> Encerrar reunião</button>}
              {onLeave && <button type="button" role="menuitem" onClick={run(onLeave)}><DoorOpen size={18} /> Sair da sessão</button>}
            </>
          ) : (
            <>
              <button type="button" role="menuitem" onClick={run(onStart)}><Play size={18} /> Iniciar reunião</button>
              {onJoin && <button type="button" role="menuitem" onClick={run(onJoin)}><Radio size={18} /> Entrar em sessão em andamento</button>}
            </>
          )}
          {!running && onCall && <button type="button" role="menuitem" onClick={run(onCall)}><PhoneCall size={18} /> Ligar e gravar</button>}
          {!running && onMicCheck && <button type="button" role="menuitem" onClick={run(onMicCheck)}><AudioLines size={18} /> Testar microfones</button>}
          {onSessions && <button type="button" role="menuitem" onClick={run(onSessions)}><FileText size={18} /> Minhas sessões</button>}
          {onHub && <button type="button" role="menuitem" onClick={run(onHub)}><Usb size={18} /> Hub de microfones</button>}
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
