import { useEffect, useState } from 'preact/hooks'
import { CheckCircle2, Mic, RotateCcw, TriangleAlert, X } from 'lucide-react'
import { ISSUE_TEXT } from '../lib/micCheck'
import { runMicCheck, type CheckStep } from '../lib/micCheckRun'
import { hubEnabled, mobileHub } from '../lib/hub'

/** "Teste de microfones": room noise, then one speaking turn per mic, then a verdict per mic. */
export function MicCheckSheet({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState<CheckStep>({ kind: 'starting' })
  const [run, setRun] = useState(0)
  const names = mobileHub()?.channelConfig().map((c) => c.name) ?? []
  const nameOf = (ch: number, total: number) => names[ch] || (total > 1 ? `Microfone ${ch + 1}` : 'Microfone do aparelho')

  useEffect(() => { void runMicCheck(hubEnabled(), setStep) }, [run])

  const busy = step.kind === 'starting' || step.kind === 'silence' || step.kind === 'turn'
  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Teste de microfones">
      <div className="sheet glass mic-check">
        <div className="sheet-head">
          <h2><Mic size={20} /> Teste de microfones</h2>
          {!busy && <button type="button" className="icon-button" aria-label="Fechar" onClick={onClose}><X size={20} /></button>}
        </div>
        {step.kind === 'starting' && <p className="mic-check-big">Abrindo os microfones…</p>}
        {step.kind === 'silence' && (
          <>
            <p className="mic-check-big">Fiquem em silêncio</p>
            <p className="hint-text">Medindo o ruído da sala · {Math.ceil(step.remainingMs / 1000)} s</p>
          </>
        )}
        {step.kind === 'turn' && (
          <>
            <p className="mic-check-big">Fale no {nameOf(step.channel, step.channels).toLowerCase().startsWith('microfone') ? '' : 'microfone '}<strong>{nameOf(step.channel, step.channels)}</strong></p>
            <p className="hint-text">Como numa reunião, por exemplo: “bom dia, testando o microfone”. {Math.ceil(step.remainingMs / 1000)} s · {step.channel + 1} de {step.channels}</p>
            <div className="hub-level mic-check-meter" aria-hidden="true"><span style={{ width: `${Math.min(100, step.level * 400)}%` }} /></div>
          </>
        )}
        {step.kind === 'error' && <p className="auth-error" role="alert">{step.message}</p>}
        {step.kind === 'done' && (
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
        {(step.kind === 'done' || step.kind === 'error') && (
          <div className="app-settings-actions">
            <button type="button" onClick={() => setRun((n) => n + 1)}><RotateCcw size={18} /> Testar de novo</button>
          </div>
        )}
      </div>
    </div>
  )
}
