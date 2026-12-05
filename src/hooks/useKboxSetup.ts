import type { Dispatch, StateUpdater } from 'preact/hooks'
import { useRef } from 'preact/hooks'
import { kpturiApi, type GuestLink, type AssistantDraft, type SetupState } from '../lib/api'
import { LOCAL_REPLIES, asksNewMeeting, matchLocalIntent, type WakeGrammar } from '../lib/localIntents'
import { numberedRecordMics } from '../lib/micVoiceCommands'
import { startPhoneRecording } from '../lib/phoneRecording'
import { parseAdminRequest } from '../lib/adminAuth'
import type { MicHub } from '../lib/micHub'
import { HUB_DEVICE_ID, KBOX_DEVICE_ID, initialDraft, kboxDeviceId, phoneId, type Ref, type Stage, type Timing } from '../lib/appHelpers'
import { mobileHub } from '../lib/hub'
import type { Message } from '../components/ConversationPanel'
import type { AdminStart } from '../components/AdminDialog'

/**
 * KBOX guided setup (runSetupTurn / begin / cancel / finish), voice routing
 * (routeKbox) and admin voice access. Moved out of App.tsx without changes;
 * everything that async loops read is a ref passed in by the caller.
 */
export function useKboxSetup({
  connected,
  setupRef,
  micHubRef,
  queueRef,
  inactivityRef,
  serverActivityRef,
  wakeGrammarRef,
  say,
  addAssistant,
  setInterpreting,
  setMessages,
  setSetup,
  setDraft,
  setStage,
  setStarting,
  setActiveSessionId,
  setGuestLinks,
  setSessionStartedAt,
  setAdminStart,
  setAdminOpen,
}: {
  connected: boolean
  setupRef: Ref<SetupState | null>
  micHubRef: Ref<MicHub | null>
  queueRef: Ref<{ blob: Blob; timing?: Timing }[]>
  inactivityRef: Ref<{ asks: number; askedAt: number }>
  serverActivityRef: Ref<number>
  wakeGrammarRef: Ref<WakeGrammar>
  say: (text: string, audioBase64?: string | null) => void
  addAssistant: (text: string, audioBase64?: string | null) => void
  setInterpreting: Dispatch<StateUpdater<boolean>>
  setMessages: Dispatch<StateUpdater<Message[]>>
  setSetup: Dispatch<StateUpdater<SetupState | null>>
  setDraft: Dispatch<StateUpdater<AssistantDraft>>
  setStage: Dispatch<StateUpdater<Stage>>
  setStarting: Dispatch<StateUpdater<boolean>>
  setActiveSessionId: Dispatch<StateUpdater<string>>
  setGuestLinks: Dispatch<StateUpdater<GuestLink[]>>
  setSessionStartedAt: Dispatch<StateUpdater<number>>
  setAdminStart: Dispatch<StateUpdater<AdminStart>>
  setAdminOpen: Dispatch<StateUpdater<boolean>>
}) {
  // ---- KBOX guided setup ----------------------------------------------------
  // The server runs the dialog (services/kbox_setup.py) and returns what the
  // KBOX says next; here we only feed it what was heard and, while the
  // participants identify themselves, which hub mic picked their voice up.
  const MIC_STEPS = new Set(['mic_presidente', 'mic_participante'])

  function recordMics() {
    const hub = micHubRef.current
    return hub ? numberedRecordMics(hub.getInputs()) : []
  }

  function micSlots() {
    return recordMics().map((m, i) => ({ number: i + 1, device_id: `${HUB_DEVICE_ID}:${m.micId}` }))
  }

  /** One setup turn. With `audio` the server transcribes it (names as hints),
   *  recognizes the voice and replies in a single request. */
  async function runSetupTurn(text: string, timing?: { speechStartAt: number; speechEndAt: number }, audio?: Blob) {
    const state = setupRef.current
    const hub = micHubRef.current
    let micNumber: number | null = null
    if (state?.step === 'mic_participante') {
      if (hub && timing?.speechStartAt) {
        const micId = hub.loudestBetween(timing.speechStartAt, timing.speechEndAt || performance.now())
        const index = recordMics().findIndex((m) => m.micId === micId)
        micNumber = index >= 0 ? index + 1 : null
      } else if (!hub) {
        // Phone: its own mic is mic 1; with the USB interface, the channel holding the floor.
        const usb = mobileHub()
        micNumber = usb ? (usb.activeChannel() ?? 0) + 1 : 1
      }
    }
    setInterpreting(true)
    // A quick "uhum" when the answer takes a moment — like a person thinking.
    const filler = window.setTimeout(() => {
      if (!queueRef.current.length) say(LOCAL_REPLIES.thinking)
    }, 1100)
    try {
      const params = {
        state,
        device_id: kboxDeviceId(),
        mic_number: micNumber,
        max_mics: hub ? Math.max(recordMics().length, 1) : Math.max(mobileHub()?.channelConfig().length ?? 1, 1),
        mics: micSlots(),
      }
      const turn = audio ? await kpturiApi.setupTurn(audio, params) : await kpturiApi.setupInterpret({ text, ...params })
      window.clearTimeout(filler)
      const heardText = 'text' in turn ? (turn as { text: string }).text : ''
      if (heardText) setMessages((m) => [...m, { role: 'user', text: heardText }])
      if (turn.state.cancelled) {
        cancelSetup(turn.reply)
        return
      }
      setupRef.current = turn.state
      setSetup(turn.state)
      addAssistant(turn.reply, turn.audio_base64)
      if (hub && MIC_STEPS.has(turn.state.step)) {
        hub.beginIdentification().catch((error) => console.error('[MicHub] identification failed', error))
      }
      if (turn.state.done) await finishSetup(turn.state)
    } catch (error) {
      addAssistant(`Não consegui falar com o servidor: ${error instanceof Error ? error.message : 'erro desconhecido'}`)
    } finally {
      window.clearTimeout(filler)
      setInterpreting(false)
    }
  }

  function beginSetup(text: string) {
    setupRef.current = null
    setSetup(null)
    setDraft(initialDraft)
    setMessages([])
    setStage('conversation')
    void runSetupTurn(text || 'nova reunião')
  }
  const beginSetupRef = useRef(beginSetup)
  beginSetupRef.current = beginSetup

  function cancelSetup(reply: string = LOCAL_REPLIES.setupCancelled) {
    micHubRef.current?.endIdentification()
    setupRef.current = null
    setSetup(null)
    setStage('home')
    setMessages([{ role: 'assistant', text: reply }])
    say(reply)
  }

  async function finishSetup(state: SetupState) {
    const mics = recordMics()
    const participants = state.participants
      .map((p) => {
        // Phone: participants are on the phone's mic channels (ch0 = its own mic).
        if (!micHubRef.current) return { device_id: `${phoneId()}:ch${Math.max(0, p.mic_number - 1)}`, name: p.name, user_id: p.user_id ?? null, role: p.role }
        const mic = mics[p.mic_number - 1]
        return mic ? { device_id: `${HUB_DEVICE_ID}:${mic.micId}`, name: p.name, user_id: p.user_id ?? null, role: p.role } : null
      })
      .filter((p): p is NonNullable<typeof p> => p !== null)
    setStarting(true)
    try {
      const created = await kpturiApi.setupStart({ state, device_id: kboxDeviceId(), participants })
      setupRef.current = null
      setSetup(null)
      setDraft({ ...initialDraft, title: created.title })
      setActiveSessionId(created.session_id)
      setGuestLinks(created.guest_links)
      setSessionStartedAt(Date.now())
      inactivityRef.current = { asks: 0, askedAt: 0 }
      serverActivityRef.current = 0
      setStage('running')
      startPhoneRecording(created.session_id, addAssistant)
      micHubRef.current?.start(created.session_id).catch((error) => {
        console.error('[MicHub] failed to start capture', error)
        addAssistant('Não consegui abrir um ou mais microfones do hub. Verifique as permissões do navegador.')
      })
    } catch (error) {
      addAssistant(`Não consegui iniciar a reunião no servidor: ${error instanceof Error ? error.message : 'erro desconhecido'}`)
    } finally {
      setStarting(false)
    }
  }

  // ---- Admin access ("acesso do administrador, Sandro") ---------------------
  async function startVoiceAdmin(name: string) {
    if (!connected) {
      setAdminStart(null)
      setAdminOpen(true)
      addAssistant('Estou sem conexão com o servidor. Digite a senha offline do administrador na tela.')
      return
    }
    try {
      const r = await kpturiApi.adminChallenge({ device_id: KBOX_DEVICE_ID, name })
      setAdminStart({ challengeId: r.challenge_id, adminName: r.admin_name, destination: r.destination })
      setAdminOpen(true)
      addAssistant(`${r.admin_name.split(' ')[0]}, enviei um código de confirmação para ${r.destination || 'o seu e-mail'}. Digite o código na tela.`)
    } catch (error) {
      addAssistant(error instanceof Error && error.message ? `${error.message}.` : 'Não consegui identificar o administrador.')
    }
  }

  /** Routes what was heard/typed before the regular assistant: admin access,
   *  the running guided setup, or the start of a new one. true = handled. */
  async function routeKbox(text: string, timing?: { speechStartAt: number; speechEndAt: number }): Promise<boolean> {
    const adminName = parseAdminRequest(text)
    if (adminName !== null) {
      await startVoiceAdmin(adminName)
      return true
    }
    if (setupRef.current) {
      const local = matchLocalIntent(text, wakeGrammarRef.current.words)
      if (local?.intent === 'cancel') {
        cancelSetup()
        return true
      }
      await runSetupTurn(text, timing)
      return true
    }
    if (asksNewMeeting(text, wakeGrammarRef.current.words)) {
      beginSetup(text)
      return true
    }
    return false
  }


  return { beginSetup, beginSetupRef, cancelSetup, runSetupTurn, routeKbox, recordMics }
}
