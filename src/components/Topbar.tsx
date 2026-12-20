import { memo } from 'preact/compat'
import { currentDb } from '../lib/auth'
import { Activity, Cloud, CloudUpload, Cpu, Mic, MicOff, Volume2, VolumeX, Wifi, WifiOff } from 'lucide-react'

export type VoiceActivity = 'offline' | 'muted' | 'processing' | 'speaking' | 'command' | 'wake' | 'idle'

const ACTIVITY_LABEL: Record<VoiceActivity, string> = {
  offline: 'Sem conexão com o servidor',
  muted: 'Microfone pausado',
  processing: 'Processando…',
  speaking: 'Falando…',
  command: 'Ouvindo seu comando',
  wake: 'Aguardando a palavra de ativação',
  idle: 'Pronta',
}

export const Topbar = memo(function Topbar({
  activity,
  muted,
  voiceEnabled,
  voicePortalOff = false,
  connected,
  onToggleMuted,
  onToggleVoice,
  onRetry,
  localVoice = false,
  localPreferred = true,
  localToggleDisabled = false,
  onToggleLocal,
  pendingSegments = 0,
}: {
  activity: VoiceActivity
  /** Wake word recognized on this machine (offline Vosk model). */
  localVoice?: boolean
  /** Operator's choice: recognize wake word/commands on this totem or on the server. */
  localPreferred?: boolean
  localToggleDisabled?: boolean
  /** Audio segments stored on this totem still waiting to be uploaded. */
  pendingSegments?: number
  onToggleLocal?: () => void
  muted: boolean
  voiceEnabled: boolean
  /** "Respostas por voz" is off in the portal. */
  voicePortalOff?: boolean
  connected: boolean
  onToggleMuted: () => void
  onToggleVoice: () => void
  onRetry: () => void
}) {
  return (
    <header className="topbar glass">
      <div className="brand">
        <span className="brand-mark"><Activity size={22} /></span>
        <div>
          <strong>KPTURI</strong>
          <small>
            Assistente de Sessão
            {currentDb().slug !== 'producao' && <span className="db-badge" title="Banco atual">{currentDb().name}</span>}
            {localVoice && <span className="local-voice-badge" title="Palavra de ativação e comandos curtos reconhecidos neste totem, sem servidor"> · Ativação local</span>}
          </small>
        </div>
      </div>
      <div className={`activity-chip ${activity}`} role="status" aria-live="polite">
        <span className="activity-dot" />
        {ACTIVITY_LABEL[activity]}
      </div>
      <div className="top-actions">
        {pendingSegments > 0 && (
          <div className="pending-upload" role="status" aria-live="polite" title="Áudio guardado neste totem; é enviado automaticamente quando a conexão voltar">
            <CloudUpload size={20} />
            <span>{pendingSegments} {pendingSegments === 1 ? 'trecho aguardando envio' : 'trechos aguardando envio'}</span>
          </div>
        )}
        {onToggleLocal && (
          <button
            className={`voice-state ${localPreferred ? 'on' : 'off'}`}
            onClick={onToggleLocal}
            disabled={localToggleDisabled}
            aria-pressed={localPreferred}
            title={
              localToggleDisabled
                ? 'Não é possível trocar durante uma sessão em andamento'
                : localPreferred
                  ? 'Reconhecimento neste totem (rápido, sem servidor). Tocar para usar o servidor.'
                  : 'Reconhecimento pelo servidor. Tocar para reconhecer neste totem.'
            }
          >
            {localPreferred ? <Cpu size={20} /> : <Cloud size={20} />}
            <span>{localPreferred ? (localVoice ? 'Local' : 'Local…') : 'Servidor'}</span>
          </button>
        )}
        <button className={`voice-state ${!muted ? 'on' : 'off'}`} onClick={onToggleMuted} aria-pressed={!muted}>
          {muted ? <MicOff size={20} /> : <Mic size={20} />}
          <span>{muted ? 'Mic pausado' : 'Mic ativo'}</span>
        </button>
        <button
          className={`voice-state ${voiceEnabled ? 'on' : 'off'} ${voicePortalOff ? 'portal-off' : ''}`}
          onClick={onToggleVoice}
          aria-pressed={voiceEnabled}
          title={
            voicePortalOff
              ? voiceEnabled
                ? 'Respostas por voz estão desativadas no portal — ativada só neste totem até a próxima mudança no portal'
                : 'Respostas por voz desativadas no portal KPTURI'
              : undefined
          }
        >
          {voiceEnabled ? <Volume2 size={20} /> : <VolumeX size={20} />}
          <span>{voicePortalOff ? (voiceEnabled ? 'Voz ativa (local)' : 'Voz off · portal') : voiceEnabled ? 'Voz ativa' : 'Voz muda'}</span>
        </button>
        <button
          className={`status-pill ${connected ? '' : 'offline'}`}
          onClick={connected ? undefined : onRetry}
          aria-label={connected ? 'Servidor conectado' : 'Servidor indisponível, tocar para tentar de novo'}
        >
          {connected ? <Wifi size={20} /> : <WifiOff size={20} />}
          <span>{connected ? 'Conectado' : 'Offline'}</span>
        </button>
      </div>
    </header>
  )
})
