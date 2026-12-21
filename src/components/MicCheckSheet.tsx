import { resumeWebMic, suspendWebMic } from '../lib/webMic'
import { useEffect, useRef, useState } from 'preact/hooks'
import { CheckCircle2, Mic, RotateCcw, Square, TriangleAlert, Usb, X } from 'lucide-react'
import { ISSUE_TEXT } from '../lib/micCheck'
import { runMicCheck, type CheckStep } from '../lib/micCheckRun'
import { hubEnabled, mobileHub } from '../lib/hub'
import { KpturiRecorder, type AudioInput } from '../plugins/kpturiRecorder'
import { applyLevel, channelLabel, inputLabel, sameInputs, type MeterState } from '../lib/externalMic'

/** Live meter of one connected input: one bar per channel, nothing is recorded. */
function InputsView() {
  const [inputs, setInputs] = useState<AudioInput[]>([])
  const [active, setActive] = useState<AudioInput | null>(null)
  const [meters, setMeters] = useState<MeterState[]>([])
  const [error, setError] = useState('')
  const handle = useRef<{ remove: () => Promise<void> } | null>(null)

  useEffect(() => {
    let alive = true
    const load = () => KpturiRecorder.listInputs()
      .then((r) => { if (alive) setInputs((prev) => (sameInputs(prev, r.inputs) ? prev : r.inputs)) })
      .catch(() => undefined)
    void load()
    const t = setInterval(load, 2000)
    return () => { alive = false; clearInterval(t) }
  }, [])

  const stop = async () => {
    setActive(null)
    setMeters([])
    await handle.current?.remove().catch(() => undefined)
    handle.current = null
    await KpturiRecorder.stop().catch(() => undefined)
    resumeWebMic('mic-test')
  }
  useEffect(() => () => { void stop() }, [])
  // The input being tested was unplugged: stop its meters.
  useEffect(() => { if (active && !inputs.some((i) => i.id === active.id)) void stop() }, [inputs])

  const start = async (input: AudioInput) => {
    setError('')
    await stop()
    setActive(input)
    try {
      // An external mic is only honoured with the WebView's phone mic released.
      if (!input.builtin) await suspendWebMic('mic-test')
      handle.current = await KpturiRecorder.addListener('level', (l) => setMeters((m) => applyLevel(m, l.channel, l.rms, Date.now())))
      await KpturiRecorder.start({
        sessionId: 'mic-live', deviceId: 'mic-live', bitrate: 32000, meterOnly: true,
        inputId: input.id, multichannel: input.channels > 1,
        vad: { speechRms: 0.02, minPeakRms: 0.03, silenceMs: 900, maxSegmentMs: 30000 },
      })
    } catch (e) {
      await stop()
      setError(e instanceof Error ? e.message : 'Não foi possível abrir o microfone.')
    }
  }

  const channels = active ? (active.channels > 1 ? active.channels : 1) : 0
  return (
    <div className="mic-live">
      {inputs.length === 0 && <p className="hint-text">Nenhum microfone encontrado.</p>}
      <ul className="mic-live-list">
        {inputs.map((i) => {
          const { title, detail } = inputLabel(i)
          return (
            <li key={i.id}>
              <button type="button" className={active?.id === i.id ? 'active' : ''} onClick={() => void start(i)}>
                {i.builtin ? <Mic size={18} /> : <Usb size={18} />}
                <strong>{title}</strong>
                <small>{detail}</small>
              </button>
            </li>
          )
        })}
      </ul>
      {error && <p className="auth-error" role="alert">{error}</p>}
      {active && (
        <>
          <div className="mic-live-bars">
            {Array.from({ length: channels }, (_, ch) => (
              <div key={ch} className="mic-live-bar">
                <small>{channelLabel(ch)}</small>
                <div className="hub-level mic-check-meter" aria-hidden="true">
                  <span style={{ width: `${(meters[ch]?.level ?? 0) * 100}%` }} />
                  <i style={{ left: `${(meters[ch]?.peak ?? 0) * 100}%` }} />
                </div>
              </div>
            ))}
          </div>
          <div className="app-settings-actions">
            <button type="button" onClick={() => void stop()}><Square size={18} /> Parar</button>
          </div>
        </>
      )}
    </div>
  )
}

/** "Teste de microfones": room noise, then one speaking turn per mic, then a verdict per mic. */
export function MicCheckSheet({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState<CheckStep>({ kind: 'starting' })
  const [run, setRun] = useState(0)
  const [view, setView] = useState<'inputs' | 'guided'>('inputs')
  const names = mobileHub()?.channelConfig().map((c) => c.name) ?? []
  const nameOf = (ch: number, total: number) => names[ch] || (total > 1 ? `Microfone ${ch + 1}` : 'Microfone do aparelho')

  useEffect(() => {
    if (view !== 'guided') return
    void runMicCheck(hubEnabled(), setStep)
  }, [run, view])

  const busy = view === 'guided' && (step.kind === 'starting' || step.kind === 'silence' || step.kind === 'turn')
  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Teste de microfones">
      <div className="sheet glass mic-check">
        <div className="sheet-head">
          <h2><Mic size={20} /> Teste de microfones</h2>
          {!busy && <button type="button" className="icon-button" aria-label="Fechar" onClick={onClose}><X size={20} /></button>}
        </div>
        <div className="mic-check-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={view === 'inputs'} className={view === 'inputs' ? 'active' : ''} disabled={busy} onClick={() => setView('inputs')}>Microfones conectados</button>
          <button type="button" role="tab" aria-selected={view === 'guided'} className={view === 'guided' ? 'active' : ''} disabled={busy} onClick={() => { setStep({ kind: 'starting' }); setView('guided'); setRun((n) => n + 1) }}>Teste guiado</button>
        </div>
        {view === 'inputs' && <InputsView />}
        {view === 'guided' && step.kind === 'starting' && <p className="mic-check-big">Abrindo os microfones…</p>}
        {view === 'guided' && step.kind === 'silence' && (
          <>
            <p className="mic-check-big">Fiquem em silêncio</p>
            <p className="hint-text">Medindo o ruído da sala · {Math.ceil(step.remainingMs / 1000)} s</p>
          </>
        )}
        {view === 'guided' && step.kind === 'turn' && (
          <>
            <p className="mic-check-big">Fale no {nameOf(step.channel, step.channels).toLowerCase().startsWith('microfone') ? '' : 'microfone '}<strong>{nameOf(step.channel, step.channels)}</strong></p>
            <p className="hint-text">Como numa reunião, por exemplo: “bom dia, testando o microfone”. {Math.ceil(step.remainingMs / 1000)} s · {step.channel + 1} de {step.channels}</p>
            <div className="hub-level mic-check-meter" aria-hidden="true"><span style={{ width: `${Math.min(100, step.level * 400)}%` }} /></div>
          </>
        )}
        {view === 'guided' && step.kind === 'error' && <p className="auth-error" role="alert">{step.message}</p>}
        {view === 'guided' && step.kind === 'done' && (
          <ul className="mic-check-results">
            {step.results.map((r) => (
              <li key={r.channel} className={r.ok ? 'ok' : 'bad'}>
                <div className="mic-check-row">
                  {r.ok ? <CheckCircle2 size={20} /> : <TriangleAlert size={20} />}
                  <strong>{nameOf(r.channel, step.results.length)}</strong>
                  <small>{r.ok ? 'Tudo certo' : r.issues.map((i) => ISSUE_TEXT[i].title).join(' · ')}</small>
                </div>
                {r.issues.map((i) => <p key={i} className="hint-text">{ISSUE_TEXT[i].tip}</p>)}
                <small className="mic-check-numbers">voz {Math.round(r.speechDb)} dB · ruído {Math.round(r.noiseDb)} dB</small>
              </li>
            ))}
          </ul>
        )}
        {view === 'guided' && (step.kind === 'done' || step.kind === 'error') && (
          <div className="app-settings-actions">
            <button type="button" onClick={() => setRun((n) => n + 1)}><RotateCcw size={18} /> Testar de novo</button>
          </div>
        )}
      </div>
    </div>
  )
}
