import { useEffect, useState } from 'preact/hooks'
import { RotateCcw, Settings, X } from 'lucide-react'
import { DEFAULT_AUTOMIX_SETTINGS, type AutomixSettings, type MicHub } from '../lib/micHub'

type SliderField = {
  key: Exclude<keyof AutomixSettings, 'tdoaEnabled'>
  label: string
  help: string
  min: number
  max: number
  step: number
  unit: string
  /** Settings are stored in natural units (seconds, ms); sliders work in
   *  whichever unit reads better to a non-technical operator. */
  toSlider: (value: number) => number
  fromSlider: (value: number) => number
  format: (value: number) => string
}

// Gate/attack/release are no longer offered: the hub stopped ducking the
// recorded audio (it pumped the volume up and down); the automix now only
// decides which mic opens a segment.
const FIELDS: SliderField[] = [
  {
    key: 'switchMarginDb',
    label: 'Margem para trocar de microfone',
    help:
      'Quanto outro microfone precisa estar mais alto (em dB) para assumir a palavra. ' +
      'Mais alto = troca menos (mais estável), mas demora mais para reagir a quem realmente começou a falar.',
    min: 1,
    max: 10,
    step: 0.5,
    unit: 'dB',
    toSlider: (v) => v,
    fromSlider: (v) => v,
    format: (v) => `${v.toFixed(1)} dB`,
  },
  {
    key: 'minHoldMs',
    label: 'Tempo mínimo com a palavra',
    help:
      'Por quanto tempo um microfone fica ativo antes de poder perder a palavra. ' +
      'Evita trocas nervosas durante pausas curtas no meio de uma frase.',
    min: 0.2,
    max: 2,
    step: 0.1,
    unit: 's',
    toSlider: (v) => v / 1000,
    fromSlider: (v) => Math.round(v * 1000),
    format: (v) => `${(v / 1000).toFixed(1)} s`,
  },
  {
    key: 'minSpeechExcessDb',
    label: 'Sensibilidade de voz',
    help:
      'Quantos dB acima do silêncio da sala já contam como "alguém está falando aqui". ' +
      'Mais baixo capta vozes mais fracas, mas também mais ruído de fundo.',
    min: 3,
    max: 15,
    step: 1,
    unit: 'dB',
    toSlider: (v) => v,
    fromSlider: (v) => v,
    format: (v) => `${Math.round(v)} dB`,
  },
]

/** Settings button + slide-over panel for tuning the hub's automix. Changes
 *  apply live and are saved on this machine (localStorage) — no restart or
 *  re-deploy needed to adjust how the dynamic gain behaves. */
export function HubSettingsButton({ hub }: { hub: MicHub | null }) {
  const [open, setOpen] = useState(false)
  if (!hub) return null
  return (
    <>
      <button type="button" className="hub-settings-trigger" onClick={() => setOpen(true)} title="Configurar ganho dinâmico">
        <Settings size={16} />
        Ajustes do ganho dinâmico
      </button>
      {open && <HubSettingsPanel hub={hub} onClose={() => setOpen(false)} />}
    </>
  )
}

function HubSettingsPanel({ hub, onClose }: { hub: MicHub; onClose: () => void }) {
  const [settings, setSettings] = useState<AutomixSettings>(() => hub.getSettings())

  useEffect(() => hub.onSettingsChange(setSettings), [hub])

  const set = (patch: Partial<AutomixSettings>) => hub.updateSettings(patch)
  const isDefault = JSON.stringify(settings) === JSON.stringify(DEFAULT_AUTOMIX_SETTINGS)

  return (
    <div className="hub-settings-overlay" onClick={onClose}>
      <div className="hub-settings-panel" onClick={(e) => e.stopPropagation()}>
        <div className="hub-settings-head">
          <div>
            <h3>Ganho dinâmico (automix)</h3>
            <p>Ajusta como o hub decide qual microfone fica aberto. As mudanças valem na hora e ficam salvas nesta máquina.</p>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <div className="hub-settings-body">
          {FIELDS.map((field) => (
            <div key={field.key} className="hub-settings-field">
              <div className="hub-settings-field-head">
                <label htmlFor={`hub-setting-${field.key}`}>{field.label}</label>
                <span className="hub-settings-value">{field.format(settings[field.key])}</span>
              </div>
              <input
                id={`hub-setting-${field.key}`}
                type="range"
                min={field.min}
                max={field.max}
                step={field.step}
                value={field.toSlider(settings[field.key])}
                onInput={(e) => set({ [field.key]: field.fromSlider(Number(e.currentTarget.value)) } as Partial<AutomixSettings>)}
              />
              <p className="hub-settings-help">{field.help}</p>
            </div>
          ))}

          <div className="hub-settings-field">
            <div className="hub-settings-field-head">
              <label htmlFor="hub-setting-tdoa">Desempate por proximidade (avançado)</label>
              <button
                id="hub-setting-tdoa"
                type="button"
                role="switch"
                aria-checked={settings.tdoaEnabled}
                className={`hub-toggle ${settings.tdoaEnabled ? 'on' : ''}`}
                onClick={() => set({ tdoaEnabled: !settings.tdoaEnabled })}
              >
                <span />
              </button>
            </div>
            <p className="hub-settings-help">
              Quando dois microfones ficam quase empatados em volume, confirma qual deles o som chegou primeiro — o mais
              próximo de quem fala recebe o som alguns milissegundos antes. Recomendado deixar ligado; desligue só para
              comparar o comportamento ou em computadores muito fracos.
            </p>
          </div>
        </div>

        <div className="hub-settings-footer">
          <button type="button" className="hub-settings-reset" disabled={isDefault} onClick={() => hub.resetSettings()}>
            <RotateCcw size={14} /> Restaurar padrões
          </button>
        </div>
      </div>
    </div>
  )
}
