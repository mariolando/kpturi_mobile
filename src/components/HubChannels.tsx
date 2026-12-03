import { useEffect, useState } from 'preact/hooks'
import { Mic, MicOff, Usb, X } from 'lucide-react'
import { KpturiRecorder, type AudioInput } from '../plugins/kpturiRecorder'
import { hubEnabled, initHub, orgPeople, renameChannel, setChannelOwner, setHubEnabled } from '../lib/hub'
import { meeting } from '../lib/phoneRecording'
import type { MobileHub } from '../lib/mobileHub'

/** USB multichannel interface: one mic per channel, each with a name and an owner. */
export function HubChannels({ onClose }: { onClose: () => void }) {
  const [hub, setHub] = useState<MobileHub | null>(null)
  const [enabled, setEnabled] = useState(hubEnabled)
  const [inputs, setInputs] = useState<AudioInput[]>([])
  const [people, setPeople] = useState<Array<{ id: string; name: string }>>([])
  const [levels, setLevels] = useState<number[]>([])
  const [, force] = useState(0)
  const [error, setError] = useState('')

  useEffect(() => {
    void initHub().then(setHub)
    KpturiRecorder.listInputs().then((r) => setInputs(r.inputs)).catch(() => undefined)
    orgPeople().then(setPeople).catch(() => undefined)
  }, [])

  useEffect(() => {
    if (!hub) return
    const off = hub.onChange(() => force((n) => n + 1))
    const offLevel = meeting.onLevel((l) => setLevels((prev) => {
      const next = [...prev]
      next[l.channel] = l.rms
      return next
    }))
    return () => { off(); offLevel() }
  }, [hub])

  if (!hub) return null
  const usb = inputs.filter((i) => i.channels > 1)
  const maxChannels = Math.max(2, ...usb.map((i) => i.channels))
  const cfg = hub.channelConfig()
  const count = Math.max(1, cfg.length)
  const recording = meeting.active()

  const setCount = (n: number) => {
    const next = Array.from({ length: n }, (_, i) => cfg[i] ?? { name: `Microfone ${i + 1}` })
    hub.configure(next)
  }
  const toggle = (on: boolean) => {
    setHubEnabled(on)
    setEnabled(on)
    if (on && cfg.length < 2) setCount(Math.min(4, maxChannels))
  }
  const run = (p: Promise<void>) => p.catch((e) => setError(e instanceof Error ? e.message : 'Não foi possível salvar.'))

  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Hub de microfones" onClick={onClose}>
      <div className="sheet glass hub-channels" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2><Usb size={20} /> Hub de microfones</h2>
          <button type="button" className="icon-button" aria-label="Fechar" onClick={onClose}><X size={20} /></button>
        </div>
        <label className="hub-switch">
          <input type="checkbox" checked={enabled} disabled={recording} onChange={(e) => toggle(e.currentTarget.checked)} />
          <span>Usar interface de áudio USB multicanal</span>
        </label>
        <p className="hint-text">
          {usb.length
            ? `Interface encontrada: ${usb.map((i) => `${i.name} (${i.channels} canais)`).join(', ')}.`
            : 'Nenhuma interface multicanal conectada. Ligue a interface USB no celular ou tablet.'}
        </p>
        {hub.warning() && <p className="auth-error" role="status">{hub.warning()}</p>}
        {error && <p className="auth-error" role="alert">{error}</p>}
        {enabled && (
          <>
            <label className="hub-count">
              <span>Canais</span>
              <select value={count} disabled={recording} onChange={(e) => setCount(Number(e.currentTarget.value))}>
                {Array.from({ length: Math.max(maxChannels, count) - 1 }, (_, i) => i + 2).map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <ul className="hub-channel-list">
              {cfg.map((c, ch) => (
                <li key={ch} className={hub.activeChannel() === ch ? 'active' : ''}>
                  <span className="hub-channel-number">{ch + 1}</span>
                  <div className="hub-channel-fields">
                    <input
                      key={c.name}
                      defaultValue={c.name}
                      aria-label={`Nome do canal ${ch + 1}`}
                      enterKeyHint="done"
                      onChange={(e) => void run(renameChannel(ch, e.currentTarget.value.trim() || `Microfone ${ch + 1}`))}
                    />
                    <select
                      value={c.ownerId ?? ''}
                      aria-label={`Quem fala no canal ${ch + 1}`}
                      onChange={(e) => {
                        const p = people.find((x) => x.id === e.currentTarget.value) ?? null
                        void run(setChannelOwner(ch, p))
                      }}
                    >
                      <option value="">Quem fala neste canal?</option>
                      {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                    <div className="hub-level" aria-hidden="true"><span style={{ width: `${Math.min(100, (levels[ch] ?? 0) * 400)}%` }} /></div>
                  </div>
                  <button
                    type="button"
                    className={hub.isMuted(ch) ? 'hub-mute muted' : 'hub-mute'}
                    aria-label={hub.isMuted(ch) ? `Reativar canal ${ch + 1}` : `Mutar canal ${ch + 1}`}
                    onClick={() => hub.setMuted(ch, !hub.isMuted(ch))}
                  >
                    {hub.isMuted(ch) ? <MicOff size={20} /> : <Mic size={20} />}
                  </button>
                </li>
              ))}
            </ul>
            {recording && <p className="hint-text">Ligar, desligar o hub e mudar o número de canais só fora da reunião.</p>}
          </>
        )}
      </div>
    </div>
  )
}
