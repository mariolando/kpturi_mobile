import { createPortal, memo } from 'preact/compat'
import { useEffect, useState } from 'preact/hooks'
import { AlertTriangle, ChevronRight, Mic, MicOff, Radio, X } from 'lucide-react'
import type { MicHub } from '../lib/micHub'
import { HubMeters } from './HubMeters'

type HubSummary = { command: string; record: number; capturing: boolean; duplicates: number; errors: number }

/** Structural hub summary — re-renders only when it actually changes (the
 *  hub emits level updates ~10x/s). */
function useHubSummary(hub: MicHub | null): HubSummary | null {
  const [summary, setSummary] = useState<HubSummary | null>(null)
  useEffect(() => {
    if (!hub) {
      setSummary(null)
      return
    }
    let lastSig = ''
    const read = () => {
      const inputs = hub.getInputs()
      const next: HubSummary = {
        command: inputs.find((i) => i.role === 'command')?.name ?? '',
        record: inputs.filter((i) => i.role === 'record').length,
        capturing: hub.isCapturing(),
        duplicates: hub.getHiddenDuplicates().length,
        errors: inputs.filter((i) => i.error).length,
      }
      const sig = JSON.stringify(next)
      if (sig !== lastSig) {
        lastSig = sig
        setSummary(next)
      }
    }
    read()
    return hub.onChange(read)
  }, [hub])
  return summary
}

/**
 * Compact footer line for the home screen: which mic drives the assistant,
 * the hub's recording mics. The full panel
 * (per-mic meters, roles, rename, dynamic-gain settings) opens
 * in a side drawer so it never competes with the orb for space.
 */
export const MicDock = memo(function MicDock({
  hub,
  deviceLabel,
  micPermission,
  muted,
  onToggleCommand,
}: {
  hub: MicHub | null
  deviceLabel: string
  micPermission: 'pending' | 'granted' | 'denied'
  muted: boolean
  onToggleCommand: () => void
}) {
  const [open, setOpen] = useState(false)
  const summary = useHubSummary(hub)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const commandName = summary ? summary.command || 'nenhum' : micPermission === 'granted' ? deviceLabel || 'padrão do sistema' : '—'
  const warn = summary ? summary.duplicates + summary.errors : 0

  return (
    <>
      <div className="mic-dock glass">
        <button
          type="button"
          className={`mic-dock-command ${muted ? 'muted' : ''}`}
          onClick={onToggleCommand}
          aria-pressed={!muted}
          aria-label={muted ? 'Reativar microfone de comando' : 'Pausar microfone de comando'}
        >
          {muted ? <MicOff size={18} /> : <Mic size={18} />}
        </button>
        <div className="mic-dock-info">
          <strong>{muted ? 'Microfone pausado' : commandName}</strong>
          <small>
            {summary && (
              <>
                {summary.record} {summary.record === 1 ? 'mic de gravação' : 'mics de gravação'}
                {summary.capturing ? ' · gravando' : ' · em espera'}
              </>
            )}
          </small>
        </div>
        {warn > 0 && (
          <span className="mic-dock-warn" title="Há microfones com problema">
            <AlertTriangle size={16} />
            {warn}
          </span>
        )}
        <button type="button" className="mic-dock-open" onClick={() => setOpen(true)}>
          <Radio size={18} />
          <span>Microfones</span>
          <ChevronRight size={18} />
        </button>
      </div>

      {open &&
        createPortal(
        <div className="mic-drawer-overlay" onClick={() => setOpen(false)}>
          <aside
            className="mic-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Microfones da organização"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mic-drawer-head">
              <Radio size={20} />
              <h2>Microfones da organização</h2>
              <button type="button" className="icon-button" onClick={() => setOpen(false)} aria-label="Fechar">
                <X size={18} />
              </button>
            </div>
            <div className="mic-drawer-body device-list compact">
              <HubMeters hub={hub} editable commandMuted={muted} onToggleCommand={onToggleCommand} />
                            <p className="hint-text">
                Ao iniciar a sessão, o servidor avisa automaticamente todos os microfones da organização — como já
                acontece no painel principal.
              </p>
            </div>
          </aside>
        </div>,
          document.body,
        )}
    </>
  )
})
