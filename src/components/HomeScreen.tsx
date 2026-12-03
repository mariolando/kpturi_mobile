import { memo } from 'preact/compat'
import type { RefObject } from 'preact'
import type { AssistantDevice } from '../lib/api'
import type { MicHub } from '../lib/micHub'
import { VoiceOrb, type OrbMode } from './VoiceOrb'
import { MicDock } from './MicDock'


function headlineFor(mode: OrbMode, wakeWord: string) {
  switch (mode) {
    case 'muted':
      return 'Microfone pausado'
    case 'heard':
      return 'Pode falar…'
    case 'listening':
      return 'Ouvindo…'
    case 'thinking':
      return 'Pensando…'
    case 'speaking':
      return 'Respondendo…'
    default:
      return <>Diga <span className="voice-wake">“{wakeWord}”</span></>
  }
}

function sublineFor(mode: OrbMode) {
  switch (mode) {
    case 'muted':
      return 'Toque no orb para voltar a ouvir.'
    case 'heard':
      return 'Entendi! Estou abrindo a conversa.'
    case 'listening':
      return 'Fale naturalmente — eu entendo o que você quer.'
    case 'thinking':
      return 'Organizando a sessão com os campos do painel KPTURI.'
    case 'speaking':
      return 'Você pode me interromper a qualquer momento.'
    default:
      return 'Estou sempre ouvindo. Diga o meu nome e “nova reunião” para começar.'
  }
}

export const HomeScreen = memo(function HomeScreen({
  orbMode,
  muted,
  levelRef,
  lowPerf,
  wakeWord,
  speechSupported,
  micPermission,
  deviceLabel,
  wakeHeard,
  caption,
  micHub,
  onOrb,
  onToggleCommand,
}: {
  orbMode: OrbMode
  muted: boolean
  levelRef: RefObject<number>
  lowPerf: boolean
  wakeWord: string
  speechSupported: boolean
  micPermission: 'pending' | 'granted' | 'denied'
  deviceLabel: string
  wakeHeard: string
  /** Last thing the assistant said (e.g. "Sessão encerrada…"), if any. */
  caption: string
  micHub: MicHub | null
  hubDeviceId: string
  devices: AssistantDevice[]
  onOrb: () => void
  onPrompt: (text: string) => void
  onToggleCommand: () => void
}) {
  const error = !speechSupported
    ? 'Este navegador não suporta captura de voz contínua. Use Chrome ou Edge atualizados.'
    : micPermission === 'denied'
      ? 'Permissão do microfone negada. Libere o microfone para este site nas configurações do navegador e recarregue a página.'
      : ''
  const liveText = error || (wakeHeard ? `“${wakeHeard}”` : caption)
  const captionKind = error ? 'error' : wakeHeard ? 'heard' : 'reply'

  return (
    <section className={`voice-home mode-${orbMode}`}>
      <div className="voice-stage">
        <div className="voice-orb-wrap">
          <VoiceOrb levelRef={levelRef} mode={orbMode} lowPerf={lowPerf} />
          <button
            type="button"
            className="voice-orb-button"
            onClick={onOrb}
            aria-label={muted ? 'Reativar o microfone' : 'Abrir conversa'}
          />
        </div>

        <div className="voice-copy">
          <h1 key={orbMode} className="voice-headline" role="status" aria-live="polite">
            {headlineFor(orbMode, wakeWord)}
          </h1>
          <p className="voice-sub">{sublineFor(orbMode)}</p>
          <p key={liveText} className={`voice-caption ${captionKind}`} aria-live="polite">
            {liveText || ' '}
          </p>
        </div>

      </div>

      <MicDock
        hub={micHub}
        deviceLabel={deviceLabel}
        micPermission={micPermission}
        muted={muted}
        onToggleCommand={onToggleCommand}
      />
    </section>
  )
})
