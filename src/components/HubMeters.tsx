import { memo } from 'preact/compat'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { Check, Circle, Mic, MicOff, Pencil, Radio, Volume2, X } from 'lucide-react'
import type { HubInput, HubMicState, MicHub, MicRole } from '../lib/micHub'

const ROLE_OPTIONS: { role: MicRole; label: string }[] = [
  { role: 'command', label: 'Comando' },
  { role: 'record', label: 'Gravar' },
  { role: 'off', label: 'Desligado' },
]

/** Live per-mic meters for the multi-mic hub — raw capture level, level after
 *  the dynamic gain (automix) and the gain applied — plus, when `editable`,
 *  a picker to choose which mic drives the assistant and which ones record.
 *  Subscribes to the hub directly so only this component re-renders at
 *  meter rate. */
export function HubMeters({ hub, editable = false, commandMuted = false, onToggleCommand }: {
  hub: MicHub | null
  editable?: boolean
  commandMuted?: boolean
  onToggleCommand?: () => void
}) {
  const [mics, setMics] = useState<HubMicState[]>(() => hub?.getStates() ?? [])
  const [inputs, setInputs] = useState<HubInput[]>(() => hub?.getInputs() ?? [])
  const [savingId, setSavingId] = useState<string | null>(null)

  useEffect(() => {
    if (!hub) return
    setMics(hub.getStates())
    setInputs(hub.getInputs())
    // The hub emits ~10x/s with fresh level numbers. Only re-render the
    // component tree when something structural changed (role, name, error,
    // speaking/active flags); raw levels are painted by <MeterBars /> straight
    // into the DOM, so the cards are not rebuilt at meter rate.
    let lastSig = ''
    return hub.onChange((states) => {
      const nextInputs = hub.getInputs()
      const sig =
        nextInputs.map((i) => `${i.micId}|${i.role}|${i.name}|${i.label}|${i.error ?? ''}`).join(';') +
        '#' +
        states.map((m) => `${m.micId}|${m.speaking ? 1 : 0}|${m.active ? 1 : 0}`).join(';') +
        '#' +
        (hub.isCapturing() ? 1 : 0) +
        hub.getHiddenDuplicates().join(',')
      if (sig === lastSig) return
      lastSig = sig
      setMics(states)
      setInputs(nextInputs)
    })
  }, [hub])

  if (!hub) return null

  const changeRole = (micId: string, role: MicRole) => {
    if (savingId) return
    setSavingId(micId)
    hub
      .setRole(micId, role)
      .catch((error) => console.error('[MicHub] failed to change mic role', error))
      .finally(() => setSavingId(null))
  }

  if (!inputs.length) {
    return (
      <div className="hub-meters">
        <div className="empty-state">Nenhum microfone detectado no hub.</div>
      </div>
    )
  }

  const meterByMic = new Map(mics.map((m) => [m.micId, m]))
  const commandInput = inputs.find((i) => i.role === 'command')
  const recordInputs = inputs.filter((i) => i.role === 'record')
  const offInputs = inputs.filter((i) => i.role === 'off')
  const recordingNow = recordInputs.filter((i) => meterByMic.get(i.micId)?.speaking).length
  const hiddenDuplicates = hub.getHiddenDuplicates()

  return (
    <div className="hub-meters">
      {hiddenDuplicates.length > 0 && (
        <div className="hub-meters-warning">
          <strong>
            {hiddenDuplicates.length === 1
              ? '1 microfone não pode ser usado separadamente'
              : `${hiddenDuplicates.length} microfones não podem ser usados separadamente`}
          </strong>
          <p>
            O navegador enxerga {hiddenDuplicates.join(', ')} como o mesmo aparelho de outro microfone igual
            conectado. Isso acontece com modelos idênticos no Firefox. Use o Chromium/Chrome no hub ou microfones de
            modelos diferentes para gravar cada um separadamente.
          </p>
        </div>
      )}
      <div className="hub-meters-summary">
        <span>
          <Mic size={13} /> {recordInputs.length} {recordInputs.length === 1 ? 'mic de gravação' : 'mics de gravação'}
          {hub.isCapturing() ? '' : ' · em espera'}
        </span>
        {recordingNow > 0 && (
          <span className="hub-meters-live">
            <Circle size={8} className="hub-live-dot" /> capturando voz agora
          </span>
        )}
      </div>
      {recordInputs.length > 1 && (
        <p className="hub-meter-note hub-meter-hint">
          Só o microfone mais próximo de quem fala fica "Ativo" por vez — os demais em "Em espera" estão funcionando
          normalmente, só silenciados automaticamente para não duplicar o áudio.
        </p>
      )}

      {commandInput && (
        <HubMicCard
          input={commandInput}
          mic={undefined}
          editable={editable}
          saving={savingId !== null}
          onChangeRole={changeRole}
          muted={commandMuted}
          onToggleMute={onToggleCommand}
        />
      )}

      {editable && recordInputs.length > 0 && (
        <p className="hub-meter-note">Por voz: “renomear microfone 1 para Presidente”. Diga “listar microfones” para consultar os nomes.</p>
      )}
      {recordInputs.map((input, index) => (
        <HubMicCard
          key={input.micId}
          input={input}
          hub={hub}
          mic={meterByMic.get(input.micId)}
          capturing={hub.isCapturing()}
          editable={editable}
          saving={savingId !== null}
          onChangeRole={changeRole}
          onToggleMute={() => changeRole(input.micId, 'off')}
          onRename={(name) => hub.renameMic(input.micId, name)}
          number={index + 1}
        />
      ))}

      {offInputs.length > 0 && (
        <details className="hub-off-group">
          <summary>{offInputs.length} microfone{offInputs.length === 1 ? '' : 's'} desligado{offInputs.length === 1 ? '' : 's'}</summary>
          {offInputs.map((input) => (
            <HubMicCard
              key={input.micId}
              input={input}
              mic={undefined}
              editable={editable}
              saving={savingId !== null}
              onChangeRole={changeRole}
              muted
              onToggleMute={() => changeRole(input.micId, 'record')}
            />
          ))}
        </details>
      )}
    </div>
  )
}

const HubMicCard = memo(HubMicCardImpl)

function HubMicCardImpl({
  input,
  mic,
  capturing = false,
  editable,
  saving,
  onChangeRole,
  onRename,
  number,
  muted = false,
  onToggleMute,
  hub,
}: {
  hub?: MicHub
  input: HubInput
  mic: HubMicState | undefined
  capturing?: boolean
  number?: number
  muted?: boolean
  onToggleMute?: () => void
  editable: boolean
  saving: boolean
  onChangeRole: (micId: string, role: MicRole) => void
  /** Only recording mics are registered on the server, so only they can be renamed. */
  onRename?: (name: string) => Promise<void>
}) {
  const state = describe(input, mic, capturing)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(input.name)
  const [renaming, setRenaming] = useState(false)
  const [renameError, setRenameError] = useState('')

  const startEditing = () => {
    setDraft(input.name)
    setRenameError('')
    setEditing(true)
  }
  const saveName = () => {
    const name = draft.trim()
    if (!onRename || !name || name === input.name) {
      setEditing(false)
      return
    }
    setRenaming(true)
    onRename(name)
      .then(() => setEditing(false))
      .catch(() => setRenameError('Não foi possível salvar o nome. Verifique a conexão com o servidor.'))
      .finally(() => setRenaming(false))
  }

  return (
    <div className={`hub-meter ${state.cls}`}>
      <div className="hub-meter-head">
        <span className={`hub-meter-icon ${state.cls}`}>{state.icon}</span>
        <div className="hub-meter-title">
          {editing ? (
            <form
              className="hub-rename"
              onSubmit={(e) => {
                e.preventDefault()
                saveName()
              }}
            >
              <input
                value={draft}
                maxLength={120}
                autoFocus
                disabled={renaming}
                placeholder="Ex.: Mesa 1 — Presidente"
                onInput={(e) => setDraft(e.currentTarget.value)}
                onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}
              />
              <button type="submit" disabled={renaming || !draft.trim()} aria-label="Salvar nome">
                <Check size={15} />
              </button>
              <button type="button" disabled={renaming} onClick={() => setEditing(false)} aria-label="Cancelar">
                <X size={15} />
              </button>
            </form>
          ) : (
            <div className="hub-meter-name">
              <strong title={input.name}>{input.name}</strong>
              {editable && onRename && (
                <button type="button" className="hub-rename-trigger" onClick={startEditing} aria-label="Renomear microfone" title="Renomear microfone">
                  <Pencil size={13} />
                </button>
              )}
            </div>
          )}
          {input.name !== input.label && <small className="hub-meter-device" title={input.label}>{input.label}</small>}
          <span className={`hub-meter-badge ${state.cls}`}>{number ? `Mic ${number} · ` : ''}{state.label}</span>
        </div>
      </div>
      {onToggleMute && (
        <button
          type="button"
          className={`hub-settings-trigger ${muted ? 'muted' : ''}`}
          aria-pressed={muted}
          disabled={saving}
          onClick={onToggleMute}
        >
          {muted ? <MicOff size={16} /> : <Mic size={16} />}
          {input.role === 'command'
            ? muted ? 'Comandos pausados · Reativar' : 'Mutar comandos'
            : muted ? 'Reativar gravação' : 'Mutar gravação'}
        </button>
      )}
      {renameError && <p className="hub-meter-note hub-meter-error">{renameError}</p>}

      {input.role === 'command' && (
        <p className="hub-meter-note">Ativa o assistente e capta comandos falados — nunca grava a sessão.</p>
      )}
      {input.role === 'off' && <p className="hub-meter-note">Ignorado: não grava nem ativa o assistente.</p>}

      {input.role === 'record' && mic && (
        <>
          {hub ? <MeterBars hub={hub} micId={input.micId} initial={mic} /> : null}
        </>
      )}
      {input.role === 'record' && input.error && <p className="hub-meter-note hub-meter-error">{input.error}</p>}
      {input.role === 'record' && !mic && !input.error && (
        <p className="hub-meter-note">
          {capturing ? 'Abrindo microfone…' : 'Aguardando a reunião — abre e grava assim que a sessão começar.'}
        </p>
      )}

      {editable && (
        <div className="hub-role-picker" role="group" aria-label={`Função de ${input.label}`}>
          {ROLE_OPTIONS.map((option) => {
            // The command mic can only be replaced by picking "Comando" on
            // another mic — there must always be exactly one.
            const locked = input.role === 'command' && option.role !== 'command'
            return (
              <button
                key={option.role}
                type="button"
                className={input.role === option.role ? 'active' : ''}
                disabled={saving || locked || input.role === option.role}
                title={locked ? "Para trocar, escolha 'Comando' em outro microfone" : undefined}
                onClick={() => onChangeRole(input.micId, option.role)}
              >
                {option.label}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

// Every recording mic except the one "holding the floor" is deliberately
// quieted by the automix — that's normal, expected behavior, not a problem.
// Giving it the same warning color/icon as a real error made most of the
// hub look broken at a glance, so "not currently speaking" always gets the
// same calm, neutral "Em espera" treatment regardless of exactly how much
// it's ducked — only a genuine open/connection failure is shown as an error.
function describe(
  input: HubInput,
  mic: HubMicState | undefined,
  capturing: boolean,
): { label: string; cls: string; icon: ComponentChildren } {
  if (input.role === 'command') return { label: 'Comando', cls: 'command', icon: <Volume2 size={18} /> }
  if (input.role === 'off') return { label: 'Desligado', cls: 'off', icon: <MicOff size={18} /> }
  if (input.error) return { label: 'Erro', cls: 'error', icon: <MicOff size={18} /> }
  if (!mic) return { label: capturing ? 'Abrindo…' : 'Em espera', cls: 'standby', icon: <Mic size={18} /> }
  if (mic.speaking) return { label: 'Gravando', cls: 'recording', icon: <Radio size={18} /> }
  if (mic.active) return { label: 'Ativo agora', cls: 'active', icon: <Mic size={18} /> }
  return { label: 'Em espera', cls: 'standby', icon: <Mic size={18} /> }
}

const toScale = (v: number) => `scaleX(${Math.min(1, Math.max(0, v))})`
const gainLabel = (db: number) => (db > -0.5 ? '0 dB' : `${Math.round(db)} dB`)

/** Capture/gain bars for one mic. Subscribes to the hub itself and writes
 *  transforms directly (compositor-only), so meter updates cost no re-render. */
const MeterBars = memo(function MeterBars({ hub, micId, initial }: { hub: MicHub; micId: string; initial: HubMicState }) {
  const rawRef = useRef<HTMLDivElement>(null)
  const outRef = useRef<HTMLDivElement>(null)
  const gainRef = useRef<HTMLDivElement>(null)
  const dbRef = useRef<HTMLElement>(null)

  useEffect(() => {
    const paint = (m: HubMicState) => {
      if (rawRef.current) rawRef.current.style.transform = toScale(m.level)
      if (outRef.current) outRef.current.style.transform = toScale(m.outputLevel)
      if (gainRef.current) gainRef.current.style.transform = toScale(Math.max(0.02, m.gain))
      if (dbRef.current) {
        const label = gainLabel(m.gainDb)
        if (dbRef.current.textContent !== label) dbRef.current.textContent = label
      }
    }
    paint(initial)
    return hub.onChange((states) => {
      const m = states.find((x) => x.micId === micId)
      if (m) paint(m)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hub, micId])

  return (
    <>
      <div className="hub-meter-row">
        <small>Captação</small>
        <div className="hub-meter-track">
          <div ref={rawRef} className="hub-meter-raw" />
          <div ref={outRef} className="hub-meter-out" />
        </div>
      </div>
      <div className="hub-meter-row">
        <small>Ganho</small>
        <div className="hub-meter-track thin">
          <div ref={gainRef} className="hub-meter-gain" />
        </div>
        <em ref={dbRef}>{gainLabel(initial.gainDb)}</em>
      </div>
    </>
  )
})
