import type { Dispatch, StateUpdater } from 'preact/hooks'
import { useEffect, useRef } from 'preact/hooks'
import { kpturiApi, type AssistantDraft, type GuestLink, type SetupState } from '../lib/api'
import { LOCAL_REPLIES } from '../lib/localIntents'
import type { MicHub } from '../lib/micHub'
import { segmentOutbox } from '../lib/outbox'
import { meeting, startPhoneRecording } from '../lib/phoneRecording'
import { INACTIVITY_ANSWER_MS, INACTIVITY_MS, initialDraft, type Ref, type Stage } from '../lib/appHelpers'
import { KpturiRecorder } from '../plugins/kpturiRecorder'
import { hubEnabled } from '../lib/hub'
import { getPhoneDeviceId } from '../lib/auth'
import { buildSharedMic, sharedMicCandidate, type SharedMicPayload } from '../lib/externalMic'
import { meetingMicSetting, meetingUsesExternal } from '../lib/micRouting'
import type { Message } from '../components/ConversationPanel'

/**
 * Meeting lifecycle: start/end the session, poll the server for a remote end
 * (web portal) and the inactivity watchdog. Moved out of App.tsx without
 * changes; refs are passed in because the timers read them asynchronously.
 */
export function useMeeting({
  stage,
  draft,
  activeSessionId,
  sessionStartedAt,
  mutedRef,
  micHubRef,
  setupRef,
  inactivityRef,
  serverActivityRef,
  addAssistant,
  addAssistantRef,
  say,
  setStarting,
  setActiveSessionId,
  setGuestLinks,
  setSessionStartedAt,
  setStage,
  setDraft,
  setMissingFields,
  setSetup,
  setMessages,
  askSharedMic,
}: {
  stage: Stage
  draft: AssistantDraft
  activeSessionId: string
  sessionStartedAt: number
  mutedRef: Ref<boolean>
  micHubRef: Ref<MicHub | null>
  setupRef: Ref<SetupState | null>
  inactivityRef: Ref<{ asks: number; askedAt: number }>
  serverActivityRef: Ref<number>
  addAssistant: (text: string, audioBase64?: string | null) => void
  addAssistantRef: Ref<(text: string, audioBase64?: string | null) => void>
  say: (text: string, audioBase64?: string | null) => void
  setStarting: Dispatch<StateUpdater<boolean>>
  setActiveSessionId: Dispatch<StateUpdater<string>>
  setGuestLinks: Dispatch<StateUpdater<GuestLink[]>>
  setSessionStartedAt: Dispatch<StateUpdater<number>>
  setStage: Dispatch<StateUpdater<Stage>>
  setDraft: Dispatch<StateUpdater<AssistantDraft>>
  setMissingFields: Dispatch<StateUpdater<string[]>>
  setSetup: Dispatch<StateUpdater<SetupState | null>>
  setMessages: Dispatch<StateUpdater<Message[]>>
  /** Asks how many people share the external mono mic; null = just one / cancelled. */
  askSharedMic: (inputName: string) => Promise<{ people: number; names: string[] } | null>
}) {
  async function startSession() {
    setStarting(true)
    try {
      let sharedMic: SharedMicPayload | null = null
      if (!micHubRef.current && meetingUsesExternal(meetingMicSetting(), true)) {
        const inputs = await KpturiRecorder.listInputs().then((r) => r.inputs).catch(() => [])
        const ext = sharedMicCandidate(inputs, hubEnabled(), true)
        if (ext) {
          const answer = await askSharedMic(ext.name)
          if (answer) sharedMic = buildSharedMic(await getPhoneDeviceId(), answer.people, answer.names)
        }
      }
      const created = await kpturiApi.assistantStart(draft, sharedMic ? { sharedMic } : {})
      setActiveSessionId(created.session_id)
      setGuestLinks(created.guest_links)
      setSessionStartedAt(Date.now())
      setStage('running')
      startPhoneRecording(created.session_id, addAssistant)
      if (micHubRef.current) {
        micHubRef.current.start(created.session_id).catch((error) => {
          console.error('[MicHub] failed to start capture', error)
          addAssistant('Não consegui abrir um ou mais microfones do hub. Verifique as permissões do navegador.')
        })
      }
      addAssistant('Sessão iniciada. Os dispositivos da organização já foram notificados.')
    } catch (error) {
      addAssistant(`Não consegui iniciar a sessão no servidor: ${error instanceof Error ? error.message : 'erro desconhecido'}`)
    } finally {
      setStarting(false)
    }
  }

  /** `endedRemotely`: the session was already ended elsewhere (web portal),
   *  so only tear down locally — don't call the end endpoint again. */
  async function endSession(endedRemotely = false) {
    if (micHubRef.current) {
      await micHubRef.current.stop().catch((error) => {
        console.error('[MicHub] failed to stop capture', error)
      })
      // Don't leave the screen while recorded audio is still unsent: give the
      // outbox a few seconds to drain, then carry on (it keeps retrying in the
      // background, and the Topbar badge keeps showing what is pending).
      await segmentOutbox.waitForDrain(10_000)
    }
    let summary = 'Reunião encerrada. A ata fica pronta em alguns minutos.'
    if (endedRemotely) await meeting.finish()
    else if (activeSessionId) {
      // Phone recording: ends on the server, or waits in the outbox when offline.
      try {
        const r = await meeting.end(activeSessionId)
        if (r.queued) summary = 'Sem internet agora: a gravação parou e o encerramento será enviado assim que a conexão voltar.'
        else {
          const ended = r.body ?? {}
          const parts = [
            ended.duration_minutes ? `${ended.duration_minutes} ${ended.duration_minutes === 1 ? 'minuto' : 'minutos'}` : '',
            ended.participants ? `${ended.participants} ${ended.participants === 1 ? 'participante' : 'participantes'}` : '',
          ].filter(Boolean)
          summary = `Reunião encerrada${parts.length ? `: ${parts.join(', ')}` : ''}. A ata fica pronta em alguns minutos.`
        }
      } catch (error) {
        addAssistant(error instanceof Error ? error.message : 'Não consegui encerrar a sessão.')
        return
      }
    }
    setStage('home')
    setDraft(initialDraft)
    setMissingFields([])
    setupRef.current = null
    setSetup(null)
    inactivityRef.current = { asks: 0, askedAt: 0 }
    setActiveSessionId('')
    setGuestLinks([])
    const closing = endedRemotely
      ? 'A sessão foi encerrada em outro aparelho ou pelo portal. O material será processado e ficará disponível no painel.'
      : summary
    setMessages([{ role: 'assistant', text: closing }])
    if (!endedRemotely) say(closing)
  }
  const endSessionRef = useRef(endSession)
  endSessionRef.current = endSession

  // A session can also be ended from the web portal — poll its status so the
  // assistant (and the hub's recording mics) stop instead of staying "running".
  useEffect(() => {
    if (stage !== 'running' || !activeSessionId) return
    let stopped = false
    const id = window.setInterval(() => {
      // The phone recorder polls the session itself (lib/meetingRecorder).
      if (meeting.active()) return
      kpturiApi
        .assistantSessionStatus(activeSessionId)
        .then((s) => {
          if (s.last_activity_at) serverActivityRef.current = Math.max(serverActivityRef.current, Date.parse(s.last_activity_at))
          if (stopped || s.status !== 'ended') return
          stopped = true
          void endSessionRef.current(true)
        })
        .catch(() => {})
    }, 5000)
    return () => {
      stopped = true
      window.clearInterval(id)
    }
  }, [stage, activeSessionId])

  // No audio for 3 minutes → ask whether to keep or end the meeting; ask again
  // after 30 s; end it after another 30 s without an answer. Voice picked up
  // by the mics after the question (the meeting resumed) also keeps it.
  useEffect(() => {
    if (stage !== 'running') return
    const id = window.setInterval(() => {
      const now = Date.now()
      const hubVoice = Math.max(micHubRef.current?.lastVoiceAt() ?? 0, meeting.lastVoiceAt())
      const last = Math.max(sessionStartedAt, hubVoice, serverActivityRef.current)
      const state = inactivityRef.current
      if (state.asks === 0) {
        if (now - last >= INACTIVITY_MS && !mutedRef.current) {
          inactivityRef.current = { asks: 1, askedAt: now }
          addAssistantRef.current(LOCAL_REPLIES.inactive)
        }
        return
      }
      // 6 s of margin: the question itself comes out of the speakers.
      if (last > state.askedAt + 6000) {
        inactivityRef.current = { asks: 0, askedAt: 0 }
        return
      }
      if (now - state.askedAt < INACTIVITY_ANSWER_MS) return
      if (state.asks === 1) {
        inactivityRef.current = { asks: 2, askedAt: now }
        addAssistantRef.current(LOCAL_REPLIES.inactive)
        return
      }
      inactivityRef.current = { asks: 0, askedAt: 0 }
      addAssistantRef.current(LOCAL_REPLIES.inactiveEnd)
      void endSessionRef.current()
    }, 5000)
    return () => window.clearInterval(id)
  }, [stage, sessionStartedAt])


  return { startSession, endSession, endSessionRef }
}
