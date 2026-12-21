import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import './App.css'
import {
  kpturiApi,
  type AssistantContext,
  type AssistantDraft,
  type GuestLink,
  type SetupState,
  type VoiceTuning,
  DEFAULT_VOICE_TUNING,
  resolveVoiceTuning,
} from './lib/api'
import { useMicLevel } from './lib/useMicLevel'
import { useStable } from './lib/useStable'
import { startSegmentOutbox } from './lib/outbox'
import { startQueues } from './lib/queues'
import { useOutboxStats } from './lib/useOutbox'
import { ASSISTANT_MIC_HINT, MicHub, resolveCommandMic } from './lib/micHub'
import { parseMicVoiceCommand, numberedRecordMics } from './lib/micVoiceCommands'
import {
  LOCAL_REPLIES,
  matchLocalIntent,
  matchWake,
  normalizeSpeech,
  asksNewMeeting,
  type IntentMatch,
  type LocalIntent,
  type WakeGrammar,
} from './lib/localIntents'
import { LocalVoiceEngine, localVoiceEnabled, type LocalResult } from './lib/localVoice'
import { useSpeech } from './hooks/useSpeech'
import { useLocalVoice } from './hooks/useLocalVoice'
import { useListening } from './hooks/useListening'
import { useKboxSetup } from './hooks/useKboxSetup'
import { useMeeting } from './hooks/useMeeting'
import {
  DEFAULT_KBOX_NAME,
  EMPTY_DEVICES,
  EMPTY_WAKE,
  HUB_DEVICE_ID,
  KBOX_DEVICE_ID,
  LOCAL_MIN_CONFIDENCE,
  WELCOME,
  canReview,
  draftHasContent,
  initialDraft,
  isLowPerfDevice,
  matchesWakeWord,
  missingLabels,
  normalize,
  toHistory,
  voiceDebugEnabled,
  type ChunkResult,
  type ListenMode,
  type PendingConfirm,
  type Stage,
} from './lib/appHelpers'
import { Topbar, type VoiceActivity } from './components/Topbar'
import { HomeScreen } from './components/HomeScreen'
import { ConversationPanel, type Message } from './components/ConversationPanel'
import { DraftPanel } from './components/DraftPanel'
import { ConfirmDialog } from './components/ConfirmDialog'
import { RunningScreen } from './components/RunningScreen'
import type { OrbMode } from './components/VoiceOrb'
import { SetupPanel } from './components/SetupPanel'
import { ReadyModal } from './components/ReadyModal'
import { MoreMenu } from './components/MoreMenu'
import { AdminDialog, type AdminStart } from './components/AdminDialog'
import { ActiveSessions } from './components/ActiveSessions'
import { HubChannels } from './components/HubChannels'
import { AppSettings } from './components/AppSettings'
import { hubEnabled, initHub, mobileHub, renameChannel } from './lib/hub'
import { MIC_BLOCKED_MESSAGE } from './lib/micPermission'
import { backgroundActive, shouldAskBattery } from './lib/background'
import { BatteryPrompt } from './components/BatteryPrompt'
import { MicCheckSheet } from './components/MicCheckSheet'
import { SharedMicSheet } from './components/SharedMicSheet'
import { hubHintText, loadSeenHints, markHintSeen, shouldShowHubHint } from './lib/externalMic'
import { CallSheet } from './components/CallSheet'
import { onWebMicChange, webMicSuspended } from './lib/webMic'
import { findExternalWebMic } from './lib/commandMic'
import { MIC_SETTINGS_EVENT, assistantSourceNow, refreshAssistantSource } from './lib/assistantMic'
import { MySessionsSheet } from './components/MySessionsSheet'
import { callRecordingAvailable } from './lib/callRecording'
import { App as CapApp } from '@capacitor/app'
import { mobileApi, presence, type ActiveSession } from './lib/meeting'
import { ENDED_REMOTELY, RECORDING_STARTED, meeting } from './lib/phoneRecording'
import { Capacitor } from '@capacitor/core'
import { cacheOfflineSecret, cachedOfflineSecret } from './lib/adminAuth'

function App({ micAllowed = true }: { micAllowed?: boolean }) {
  const outbox = useOutboxStats()
  useEffect(() => { startSegmentOutbox(); startQueues() }, [])
  const [stage, setStage] = useState<Stage>('home')
  const [draft, setDraft] = useState<AssistantDraft>(initialDraft)
  const [context, setContext] = useState<AssistantContext | null>(null)
  const [missingFields, setMissingFields] = useState<string[]>([])
  const [messages, setMessages] = useState<Message[]>([
    { role: 'assistant', text: WELCOME },
  ])
  const [listenMode, setListenMode] = useState<ListenMode>('idle')
  const [voiceEnabled, setVoiceEnabled] = useState(true)
  const [activeSessionId, setActiveSessionId] = useState('')
  const [guestLinks, setGuestLinks] = useState<GuestLink[]>([])
  const [connected, setConnected] = useState(false)
  const [starting, setStarting] = useState(false)
  // "Corrigir" on the ready modal hides it until the setup changes again.
  const [readyHiddenFor, setReadyHiddenFor] = useState<number | null>(null)
  // Phone joined someone else's session: it may leave, only the creator ends.
  const [canEnd, setCanEnd] = useState(true)
  const [activeList, setActiveList] = useState<ActiveSession[] | null>(null)
  const [hubOpen, setHubOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [batteryAsk, setBatteryAsk] = useState(false)
  const [micCheckOpen, setMicCheckOpen] = useState(false)
  const [sharedAsk, setSharedAsk] = useState<{ inputName: string; resolve: (a: { people: number; names: string[] } | null) => void } | null>(null)
  const askSharedMic = useStable((inputName: string) => new Promise<{ people: number; names: string[] } | null>((resolve) => setSharedAsk({ inputName, resolve })))
  const [hubHint, setHubHint] = useState<{ name: string; channels: number } | null>(null)
  const [callOpen, setCallOpen] = useState(false)
  const [sessionsOpen, setSessionsOpen] = useState(false)
  useEffect(() => { void shouldAskBattery().then(setBatteryAsk) }, [])
  useEffect(() => { void initHub() }, [])
  // Portal shows this phone and its mics as online while the app is open.
  useEffect(() => {
    void presence.start()
    const onRecording = () => presence.now()
    window.addEventListener(RECORDING_STARTED, onRecording)
    return () => { window.removeEventListener(RECORDING_STARTED, onRecording); presence.stop() }
  }, [])
  useEffect(() => { presence.now() }, [stage])
  useEffect(() => {
    if (!micAllowed) addAssistantRef.current(MIC_BLOCKED_MESSAGE)
  }, [])
  const [interpreting, setInterpreting] = useState(false)
  // Detected synchronously so the very first paint already uses the cheap
  // (no blur / no animation) styles on the Pi — no extra render, no flash.
  const [lowPerf] = useState(isLowPerfDevice)
  const [connectionChecked, setConnectionChecked] = useState(false)
  const [sessionStartedAt, setSessionStartedAt] = useState(0)
  // KBOX guided setup (null = not preparing a meeting) and admin access.
  const [setup, setSetup] = useState<SetupState | null>(null)
  const setupRef = useRef<SetupState | null>(null)
  const [adminOpen, setAdminOpen] = useState(false)
  const [adminStart, setAdminStart] = useState<AdminStart>(null)
  const inactivityRef = useRef<{ asks: number; askedAt: number }>({ asks: 0, askedAt: 0 })
  const serverActivityRef = useRef(0)
  const wakePendingRef = useRef<number | null>(null)
  // Speech heard while a turn is still being processed ("thinking") is queued
  // and handled right after it — like a person adding something mid-thought.
  const busyRef = useRef(false)
  const queueRef = useRef<{ blob: Blob; timing?: { speechStartAt: number; speechEndAt: number } }[]>([])

  const [muted, setMuted] = useState(false)
  const [heard, setHeard] = useState(false)
  // Mic reserved for wake word/commands (VITE_KPTURI_ASSISTANT_MIC); undefined
  // = system default. The hub never records from this mic.
  const [assistantMicId, setAssistantMicId] = useState<string | undefined>(undefined)
  const assistantMicIdRef = useRef<string | undefined>(undefined)
  const [assistantNative, setAssistantNative] = useState(false)
  // Follows setting + plugged inputs + meeting state (the poll also notices an unplugged mic).
  useEffect(() => {
    const sync = () => { void refreshAssistantSource().then((s) => setAssistantNative(s === 'native-external')).catch(() => {}) }
    sync()
    const id = window.setInterval(sync, 2000)
    window.addEventListener(MIC_SETTINGS_EVENT, sync)
    return () => { window.clearInterval(id); window.removeEventListener(MIC_SETTINGS_EVENT, sync) }
  }, [])
  const [webMicOff, setWebMicOff] = useState(webMicSuspended())
  useEffect(() => onWebMicChange(setWebMicOff), [])
  const {
    levelRef,
    permission: micPermission,
    deviceLabel,
    streamRef: sharedStreamRef,
    ctxRef: sharedCtxRef,
  } = useMicLevel({
    // Released while a native capture uses an external mic (see lib/webMic.ts).
    disabled: webMicOff,
    sampleIntervalMs: lowPerf ? 200 : 50,
    deviceId: assistantMicId,
    paused: stage !== 'home' && stage !== 'conversation',
  })
  const [wakeHeard, setWakeHeard] = useState('')
  const [speechSupported, setSpeechSupported] = useState(true)

  // Offline recognizer (Vosk/WASM) for the wake word and short commands. One
  // engine/recognizer for the whole app; loaded in the background after the
  // first paint. Any failure leaves the original server-only flow in place.
  const localPreferredRef = useRef<boolean | null>(null)
  if (localPreferredRef.current === null) localPreferredRef.current = localVoiceEnabled()
  const localEngineRef = useRef<LocalVoiceEngine | null>(null)
  if (!localEngineRef.current) localEngineRef.current = new LocalVoiceEngine()
  const listenModeRef = useRef<ListenMode>('idle')
  const wakeGrammarRef = useRef<WakeGrammar>(EMPTY_WAKE)
  const localWakeOkRef = useRef(false)
  const wakePartialHitsRef = useRef(0)
  const lastWakeAtRef = useRef(0)
  const pendingConfirmRef = useRef<PendingConfirm | null>(null)
  const runningArmedUntilRef = useRef(0)
  const chunkAbortRef = useRef<(() => void) | null>(null)
  const [debugLine, setDebugLine] = useState('')
  const [voiceDebug] = useState(voiceDebugEnabled)

  const micHubRef = useRef<MicHub | null>(null)
  const [micHub, setMicHub] = useState<MicHub | null>(null)
  const listenGenRef = useRef(0)
  const micStreamRef = useRef<MediaStream | null>(null)
  const submitAudioRef = useRef<(blob: Blob, timing?: { speechStartAt: number; speechEndAt: number }) => Promise<void> | void>(() => {})
  const wakeBufferRef = useRef('')
  const stageRef = useRef(stage)
  const contextRef = useRef<AssistantContext | null>(null)
  const mutedRef = useRef(muted)
  const canEndRef = useRef(true)
  const draftRef = useRef(draft)
  const messagesRef = useRef(messages)
  const voiceEnabledRef = useRef(voiceEnabled)
  const interpretingRef = useRef(interpreting)
  const submitTextRef = useRef<(text: string) => void>(() => {})
  stageRef.current = stage
  setupRef.current = setup
  contextRef.current = context
  mutedRef.current = muted
  canEndRef.current = canEnd
  draftRef.current = draft
  messagesRef.current = messages
  voiceEnabledRef.current = voiceEnabled
  interpretingRef.current = interpreting
  listenModeRef.current = listenMode

  const tipoLabel = useMemo(() => {
    const org = context?.organizations.find((o) => o.id === draft.organization_id)
    if (!draft.tipo) return 'Automático (detectar pela fala)'
    return org?.tipos.find((t) => t.value === draft.tipo)?.label ?? draft.tipo
  }, [context, draft.organization_id, draft.tipo])

  const contextSigRef = useRef('')
  // Portal-controlled voice settings. Read through refs by the capture loop
  // so a change in the portal applies on the next turn without re-rendering.
  const voiceTuningRef = useRef<VoiceTuning>(DEFAULT_VOICE_TUNING)
  // Last "Respostas por voz" value seen from the server: a change there
  // always wins over the local "Voz ativa" toggle (which stays a temporary
  // override until the portal changes again).
  const serverVoiceRef = useRef<boolean | null>(null)
  const loadContext = useCallback(async () => {
    try {
      const ctx = await kpturiApi.assistantContext(KBOX_DEVICE_ID)
      cacheOfflineSecret(ctx.offline_admin)
      voiceTuningRef.current = resolveVoiceTuning(ctx.voice_tuning)
      const serverVoice = ctx.voice_enabled !== false
      if (serverVoice !== serverVoiceRef.current) {
        serverVoiceRef.current = serverVoice
        setVoiceEnabled(serverVoice)
      }
      // The poll returns the same payload most of the time; keeping the old
      // object avoids re-rendering every device list for nothing.
      const signature = JSON.stringify(ctx)
      if (signature !== contextSigRef.current) {
        contextSigRef.current = signature
        setContext(ctx)
      }
      setConnected(true)
    } catch {
      setConnected(false)
    } finally {
      setConnectionChecked(true)
    }
  }, [])

  useEffect(() => {
    if (lowPerf) document.body.classList.add('low-perf')
  }, [lowPerf])

  useEffect(() => {
    const initial = window.setTimeout(loadContext, 0)
    const id = window.setInterval(() => {
      if (!document.hidden) void loadContext()
    }, 15000)
    return () => {
      window.clearTimeout(initial)
      window.clearInterval(id)
    }
  }, [loadContext])

  const pinAssistantMic = useCallback((deviceId: string | undefined) => {
    if (deviceId === assistantMicIdRef.current) return
    assistantMicIdRef.current = deviceId
    // Drop the cached stream so the next command records from the new mic.
    micStreamRef.current?.getTracks().forEach((t) => t.stop())
    micStreamRef.current = null
    setAssistantMicId(deviceId)
  }, [])

  // Pin the assistant to the command mic once labels are readable. In hub
  // mode the hub drives it (operator picks the mic in the UI).
  useEffect(() => {
    if (micPermission !== 'granted' || HUB_DEVICE_ID || !ASSISTANT_MIC_HINT) return
    resolveCommandMic()
      .then((mic) => {
        if (!mic) console.warn('[MIC] VITE_KPTURI_ASSISTANT_MIC not found, using system default:', ASSISTANT_MIC_HINT)
        else pinAssistantMic(mic.deviceId)
      })
      .catch(() => {})
  }, [micPermission, pinAssistantMic])

  // Phone: the assistant listens through an external mic (USB lavalier
  // receiver, wired headset) whenever one is plugged in; back to the phone's
  // mic when it is removed.
  useEffect(() => {
    if (micPermission !== 'granted' || HUB_DEVICE_ID || ASSISTANT_MIC_HINT) return
    const md = navigator.mediaDevices
    const follow = () => { void findExternalWebMic(md).then(pinAssistantMic).catch(() => {}) }
    follow()
    md?.addEventListener?.('devicechange', follow)
    return () => md?.removeEventListener?.('devicechange', follow)
  }, [micPermission, pinAssistantMic])

  // Multi-mic hub: detect connected USB mics and register each one as its
  // own linkable device, independent of whether a session is running.
  useEffect(() => {
    if (!HUB_DEVICE_ID) return
    const hub = new MicHub(HUB_DEVICE_ID)
    micHubRef.current = hub
    setMicHub(hub)
    const offCommand = hub.onCommandMicChange((mic) => pinAssistantMic(mic?.deviceId))
    // Only registers/syncs the mics here — the recording mics are opened just
    // while a session runs; outside one only the command mic listens.
    hub.syncMics().catch((error) => {
      console.error('[MicHub] initial sync failed', error)
    })
    const id = window.setInterval(() => {
      // Avoid re-probing the mic (extra getUserMedia prompt/flicker) while a
      // capture session is actively using the already-open mic streams.
      if (stageRef.current === 'running') return
      hub.syncMics().catch(() => {})
    }, 30000)
    // AudioContext starts suspended until a user gesture — meters stay flat.
    const resume = () => hub.resume()
    window.addEventListener('pointerdown', resume)
    window.addEventListener('keydown', resume)
    return () => {
      window.clearInterval(id)
      window.removeEventListener('pointerdown', resume)
      window.removeEventListener('keydown', resume)
      offCommand()
      void hub.dispose()
    }
  }, [pinAssistantMic])

  const { speaking, say, stopSpeaking } = useSpeech({
    voiceEnabled,
    voiceEnabledRef,
    connected,
    voiceTuningRef,
    muted,
    stage,
    lowPerf,
    levelRef,
  })

  const orbMode: OrbMode = muted
    ? 'muted'
    : heard
      ? 'heard'
      : interpreting
        ? 'thinking'
        : speaking
          ? 'speaking'
          : listenMode === 'command'
            ? 'listening'
            : listenMode === 'wake'
              ? 'wake'
              : 'idle'

  function addAssistant(text: string, audioBase64?: string | null) {
    setMessages((m) => [...m, { role: 'assistant', text }])
    // Someone already said more while this reply was being prepared: it is
    // outdated — show it, but only the reply to the newest speech is spoken.
    if (queueRef.current.length) return
    say(text, audioBase64)
  }

  const addAssistantRef = useRef(addAssistant)
  addAssistantRef.current = addAssistant

  const setListenModeSync = useCallback((mode: ListenMode) => {
    listenModeRef.current = mode
    setListenMode(mode)
  }, [])

  function stopRecognition() {
    listenGenRef.current += 1
    chunkAbortRef.current?.()
    setListenModeSync('idle')
  }

  /** "[VOICE-LAT]" console line (+ optional on-screen debug line). */
  const logLatency = useCallback((label: string, speechStartAt: number, speechEndAt: number, extra = '') => {
    const now = performance.now()
    const fromStart = speechStartAt ? Math.round(now - speechStartAt) : -1
    const fromEnd = speechEndAt ? Math.round(now - speechEndAt) : -1
    const line = `${label}: início da fala→ação ${fromStart} ms · fim da fala→ação ${fromEnd} ms${extra ? ` · ${extra}` : ''}`
    console.info(`[VOICE-LAT] ${line}`)
    setDebugLine(line)
  }, [])

  const { recordChunk } = useListening({
    sharedStreamRef,
    sharedCtxRef,
    micStreamRef,
    assistantMicIdRef,
    listenGenRef,
    chunkAbortRef,
    voiceTuningRef,
    levelRef,
  })

  // Wake word heard (server transcript or local Vosk): greet and open the
  // conversation — the same reaction whichever path detected it.
  const onWakeDetected = useCallback((heardText = '') => {
    wakeBufferRef.current = ''
    wakePartialHitsRef.current = 0
    lastWakeAtRef.current = performance.now()
    if (wakePendingRef.current !== null) {
      window.clearTimeout(wakePendingRef.current)
      wakePendingRef.current = null
    }
    stopRecognition()
    // "KBOX, nova reunião!" in one breath: go straight to the guided setup.
    if (heardText && asksNewMeeting(heardText, wakeGrammarRef.current.words)) {
      beginSetupRef.current(heardText)
      return
    }
    setHeard(true)
    const { greeting_text: greeting, wake_reply_delay_ms: replyDelay } = voiceTuningRef.current
    addAssistantRef.current(greeting)
    window.setTimeout(() => {
      setHeard(false)
      setStage('conversation')
    }, replyDelay)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Local wake detection is usable right now (model + grammar + mic). */
  const localWakeUsable = useCallback(
    () => assistantSourceNow() === 'web' && localWakeOkRef.current && Boolean(localEngineRef.current?.ready && localEngineRef.current.attached),
    [],
  )
  const localCommandUsable = useCallback(
    () => assistantSourceNow() === 'web' && Boolean(localEngineRef.current?.ready && localEngineRef.current.attached),
    [],
  )
  const runLocalIntentRef = useRef<(match: IntentMatch) => Promise<boolean>>(async () => false)

  /** Intent from the Vosk final results of the utterance just recorded. */
  const localIntentFromFinals = useCallback(
    async (flush: boolean): Promise<{ match: IntentMatch; result: LocalResult } | null> => {
      const engine = localEngineRef.current
      if (!engine) return null
      if (flush) await engine.flush(350)
      const finals = engine.takeFinals().filter((r) => normalizeSpeech(r.text))
      if (!finals.length) return null
      const text = finals.map((r) => r.text).join(' ')
      const confidence = Math.min(...finals.map((r) => r.confidence))
      if (confidence < LOCAL_MIN_CONFIDENCE) return null
      const match = matchLocalIntent(text, wakeGrammarRef.current.words)
      return match ? { match, result: finals[finals.length - 1] } : null
    },
    [],
  )

  // Continuous listening loop: records a chunk, transcribes it server-side,
  // handles the text, then repeats until stopped (generation bump). With the
  // local recognizer ready, wake mode runs only on Vosk (no recording/upload)
  // and command mode checks Vosk's result before uploading the chunk.
  const startListening = useCallback(
    (mode: 'wake' | 'command') => {
      if (!('MediaRecorder' in window)) {
        setSpeechSupported(false)
        addAssistantRef.current('Captura de áudio não disponível neste navegador. Use o campo de texto.')
        return
      }
      if (mutedRef.current) return
      const gen = ++listenGenRef.current
      setListenModeSync(mode)
      if (mode === 'wake') {
        wakeBufferRef.current = ''
        wakePartialHitsRef.current = 0
        setWakeHeard('')
        // Vosk listens continuously (see the engine effect) — nothing to
        // record or upload here.
        if (localWakeUsable()) return
      }

      const stageOk = (s: Stage) => (mode === 'wake' ? s === 'home' : s === 'conversation' || s === 'confirm')
      const loop = async () => {
        let handedOff = false
        while (gen === listenGenRef.current && !mutedRef.current) {
          if (!stageOk(stageRef.current)) break
          if (mode === 'wake' && localWakeUsable()) {
            // The model finished loading meanwhile: Vosk takes over.
            handedOff = true
            break
          }
          const useLocal = mode === 'command' && localCommandUsable()
          if (useLocal) localEngineRef.current!.takeFinals()
          let chunk: ChunkResult
          try {
            const tuning = voiceTuningRef.current
            chunk = await recordChunk(mode === 'wake' ? tuning.wake_chunk_ms : tuning.command_max_ms)
          } catch (error) {
            // Don't stop listening for good on a transient mic error (e.g.
            // the command mic was just changed) — retry shortly instead.
            console.warn('[MIC] recording failed, retrying', error)
            micStreamRef.current = null
            await new Promise((r) => window.setTimeout(r, 1000))
            continue
          }
          if (gen !== listenGenRef.current || !stageOk(stageRef.current)) break

          if (useLocal && localCommandUsable()) {
            const local = await localIntentFromFinals(chunk.heardSpeech)
            if (gen !== listenGenRef.current || !stageOk(stageRef.current)) break
            if (local) {
              const handled = await runLocalIntentRef.current(local.match)
              if (handled) {
                logLatency(`comando local "${local.match.phrase}" (Vosk)`, chunk.speechStartAt || local.result.speechStartAt, chunk.speechEndAt || local.result.speechEndAt)
                continue
              }
            }
          }
          // Pure silence: nothing to transcribe, go straight back to listening.
          if (!chunk.heardSpeech) continue

          if (mode === 'wake') {
            let text = ''
            const t0 = performance.now()
            try {
              const res = await kpturiApi.transcribe(chunk.blob)
              text = res.text.trim()
            } catch {
              await new Promise((r) => window.setTimeout(r, 1500))
              continue
            }
            if (!text) continue
            const wakeWord = normalize(contextRef.current?.wake_word || 'hey kpturi')
            wakeBufferRef.current = normalize(`${wakeBufferRef.current} ${text}`).slice(-160)
            setWakeHeard(wakeBufferRef.current.slice(-60))
            if (matchesWakeWord(wakeBufferRef.current, wakeWord)) {
              logLatency('wake servidor', chunk.speechStartAt, chunk.speechEndAt, `transcrição ${Math.round(performance.now() - t0)} ms`)
              onWakeDetected(wakeBufferRef.current)
              break
            }
          } else {
            // Not awaited: keeps listening while the KBOX "thinks"; speech heard
            // meanwhile is queued by submitAudio and handled next.
            void submitAudioRef.current(chunk.blob, chunk)
          }
        }
        if (gen === listenGenRef.current && !handedOff) setListenModeSync('idle')
      }
      void loop()
    },
    [recordChunk, setListenModeSync, localWakeUsable, localCommandUsable, localIntentFromFinals, logLatency, onWakeDetected],
  )

  const startWakeListening = useCallback(() => startListening('wake'), [startListening])
  const startCommandListening = useCallback(() => startListening('command'), [startListening])

  // Saved in the backend: the KBOX name set by its admin, else the portal wake word.
  const wakeWordSetting = context?.device_name || context?.wake_word || DEFAULT_KBOX_NAME
  const handleLocalResultRef = useRef<(r: LocalResult) => void>(() => {})
  const { localReady, wakeGrammar } = useLocalVoice({
    localEngineRef,
    wakeWordSetting,
    voiceTuningRef,
    sharedStreamRef,
    sharedCtxRef,
    stage,
    listenMode,
    muted,
    speaking,
    wakeGrammarRef,
    localWakeOkRef,
    handleLocalResultRef,
    localDisabled: assistantNative,
  })

  useEffect(() => {
    // Pause the microphone recognizer while the assistant is speaking (TTS),
    // otherwise its own voice coming out of the speakers gets picked back up
    // by the mic and re-transcribed as if the operator had said it — causing
    // the assistant to "hear itself" and reply to its own messages.
    if (muted || speaking) {
      stopRecognition()
      return
    }
    if (stage === 'home') {
      startWakeListening()
    } else if (stage === 'conversation' || stage === 'confirm') {
      // Confirm screen: listens for "iniciar" / "corrigir" (local commands).
      startCommandListening()
    } else {
      stopRecognition()
    }
    return () => stopRecognition()
    // localReady: hand the wake word over to Vosk once it loads (or back to
    // the server if it fails).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, muted, speaking, localReady, wakeGrammar, assistantNative])

  async function handleMicCommand(text: string): Promise<boolean> {
    const usb = mobileHub()
    if (!micHubRef.current && usb) {
      const inputs = usb.channelConfig().map((c, i) => ({ micId: `ch${i}`, label: c.name, name: c.name, role: 'record' as const }))
      const command = parseMicVoiceCommand(text, inputs)
      if (!command) return false
      if (command.kind === 'list') addAssistant(inputs.map((m, i) => `Microfone ${i + 1}: ${m.name}.`).join(' '))
      else if (command.kind === 'rename-not-found') addAssistant(`Não consegui identificar o microfone ${command.ref}. Diga “listar microfones” para consultar os números.`)
      else {
        try {
          await renameChannel(command.number - 1, command.name)
          addAssistant(`Microfone ${command.number} renomeado para ${command.name}. O nome foi salvo no servidor.`)
        } catch {
          addAssistant('Não consegui salvar o nome do microfone. Verifique a conexão e tente novamente.')
        }
      }
      return true
    }
    const hub = micHubRef.current
    if (!hub) return false
    const command = parseMicVoiceCommand(text, hub.getInputs())
    if (!command) return false
    if (command.kind === 'list') {
      const mics = numberedRecordMics(hub.getInputs())
      addAssistant(mics.length
        ? mics.map((mic, i) => `Microfone ${i + 1}: ${mic.name}.`).join(' ')
        : 'Nenhum microfone de gravação configurado.')
    } else if (command.kind === 'rename-not-found') {
      addAssistant(`Não consegui identificar o microfone ${command.ref}. Diga “listar microfones” para consultar os números.`)
    } else {
      try {
        await hub.renameMic(command.target.micId, command.name)
        addAssistant(`Microfone ${command.number} renomeado para ${command.name}. O nome foi salvo no servidor.`)
      } catch {
        addAssistant('Não consegui salvar o nome do microfone. Verifique a conexão e tente novamente.')
      }
    }
    return true
  }

  // ---- Local commands (no Gemini) ------------------------------------------
  // Same actions as the on-screen buttons; replies are short fixed phrases
  // pre-synthesized at startup (speakCacheRef).
  function openReview(): boolean {
    const current = draftRef.current
    if (!canReview(current)) {
      addAssistant(`${LOCAL_REPLIES.missing} Falta: ${missingLabels(current, missingFields).join(', ')}.`)
      return true
    }
    setStage('confirm')
    addAssistant(LOCAL_REPLIES.review)
    return true
  }

  function cancelDraft() {
    setDraft(initialDraft)
    setMissingFields([])
    setStage('home')
    setMessages([{ role: 'assistant', text: LOCAL_REPLIES.cancelled }])
    say(LOCAL_REPLIES.cancelled)
  }

  function askConfirmation(action: PendingConfirm['action']) {
    pendingConfirmRef.current = { action, expiresAt: Date.now() + 15000 }
    addAssistant(action === 'end' ? LOCAL_REPLIES.askEnd : LOCAL_REPLIES.askCancel)
  }

  /** Runs a recognized intent. false = not a local command in this state
   *  (the text then goes to the server/Gemini as before). */
  async function runLocalIntent(match: IntentMatch): Promise<boolean> {
    const intent: LocalIntent = match.intent
    const current = stageRef.current
    if (setupRef.current && !['pause_listening', 'resume_listening', 'voice_off', 'voice_on'].includes(intent)) {
      if (intent === 'cancel') cancelSetup()
      else void runSetupTurn(match.phrase)
      return true
    }
    if (intent === 'join_session') {
      if (current === 'running') return false
      void openJoinRef.current()
      return true
    }
    if (intent === 'new_meeting') {
      if (current === 'running') return false
      beginSetup('nova reunião')
      return true
    }
    if (intent === 'keep') {
      if (current !== 'running' || !inactivityRef.current.asks) return false
      inactivityRef.current = { asks: 0, askedAt: 0 }
      addAssistant(LOCAL_REPLIES.kept)
      return true
    }
    const pending = pendingConfirmRef.current
    if (pending && Date.now() < pending.expiresAt) {
      const yes = intent === 'yes' || intent === 'confirm'
      const no = intent === 'no' || intent === 'cancel' || intent === 'back'
      if (yes || no) {
        pendingConfirmRef.current = null
        if (no) addAssistant(LOCAL_REPLIES.keep)
        else if (pending.action === 'end') void endSessionRef.current()
        else cancelDraft()
        return true
      }
    }
    pendingConfirmRef.current = null
    switch (intent) {
      case 'start':
        if (current === 'confirm') {
          if (!starting) void startSession()
          return true
        }
        return current === 'conversation' ? openReview() : false
      case 'confirm':
        if (current === 'confirm') {
          if (!starting) void startSession()
          return true
        }
        // Not ready yet: Gemini may be asking something "confirmar" answers.
        return current === 'conversation' && canReview(draftRef.current) ? openReview() : false
      case 'review':
        if (current === 'confirm') {
          addAssistant(LOCAL_REPLIES.review)
          return true
        }
        return current === 'conversation' ? openReview() : false
      case 'back':
      case 'cancel':
        if (current === 'confirm') {
          // Same as the "Corrigir" button.
          setStage('conversation')
          addAssistant(LOCAL_REPLIES.back)
          return true
        }
        if (current !== 'conversation') return false
        if (intent === 'back' || !draftHasContent(draftRef.current)) {
          setStage('home')
          addAssistant(LOCAL_REPLIES.backHome)
          return true
        }
        askConfirmation('cancel')
        return true
      case 'end':
        // "KBOX, finalizar reunião!" ends it right away (product spec).
        if (current === 'running' && !canEndRef.current) {
          addAssistant('Só quem criou a sessão pode encerrar. Para parar de gravar neste celular, use “Sair da sessão” no menu.')
        } else if (current === 'running') {
          addAssistant(LOCAL_REPLIES.ending)
          void endSessionRef.current()
        } else addAssistant(LOCAL_REPLIES.noSession)
        return true
      case 'pause_listening':
        setMuted(true)
        addAssistant(LOCAL_REPLIES.paused)
        return true
      case 'resume_listening':
        setMuted(false)
        addAssistant(LOCAL_REPLIES.listening)
        return true
      case 'voice_off':
        stopSpeaking()
        setVoiceEnabled(false)
        voiceEnabledRef.current = false
        setMessages((m) => [...m, { role: 'assistant', text: 'Respostas por voz desativadas.' }])
        return true
      case 'voice_on':
        setVoiceEnabled(true)
        voiceEnabledRef.current = true
        addAssistant(LOCAL_REPLIES.voiceOn)
        return true
      case 'mic_list':
        return handleMicCommand('listar microfones')
      default:
        // "sim"/"não" with nothing pending answer Gemini's last question.
        return false
    }
  }
  runLocalIntentRef.current = runLocalIntent

  // Vosk results outside the command loop: wake word (home) and the running
  // session's "encerrar a sessão". Command-mode results are read by the loop;
  // here they only close the recording early when they already match.
  function handleLocalResult(r: LocalResult) {
    const current = stageRef.current
    const mode = listenModeRef.current
    const grammar = wakeGrammarRef.current
    if (current === 'home' && mode === 'wake' && localWakeOkRef.current) {
      if (r.final) setWakeHeard(normalizeSpeech(r.text).slice(-60))
      if (performance.now() - lastWakeAtRef.current < 2000) return
      const hit = matchWake(r.text, grammar, { final: r.final, confidence: r.confidence })
      if (!hit) {
        wakePartialHitsRef.current = 0
        return
      }
      // Partial results: require the match on two consecutive updates
      // (debounce against a single noisy frame), then give the final result
      // a moment to arrive — it may carry "nova reunião" after the wake word.
      if (!r.final) {
        if (++wakePartialHitsRef.current < 2 || wakePendingRef.current !== null) return
        wakePendingRef.current = window.setTimeout(() => {
          wakePendingRef.current = null
          logLatency(`wake local (parcial "${normalizeSpeech(r.text)}")`, r.speechStartAt, r.speechEndAt)
          onWakeDetected('')
        }, 1200)
        return
      }
      logLatency(`wake local (final "${normalizeSpeech(r.text)}")`, r.speechStartAt, r.speechEndAt)
      onWakeDetected(r.text)
      return
    }
    if (!r.final || r.confidence < LOCAL_MIN_CONFIDENCE) return
    if (mode === 'command' && (current === 'conversation' || current === 'confirm')) {
      if (matchLocalIntent(r.text, grammar.words)) chunkAbortRef.current?.()
      return
    }
    if (current !== 'running' || mutedRef.current) return
    const now = performance.now()
    const normalized = normalizeSpeech(r.text)
    const hasWake = grammar.strong.some((p) => ` ${normalized} `.includes(` ${p} `)) || grammar.weak.some((p) => normalized.startsWith(`${p} `) || normalized === p)
    const match = matchLocalIntent(r.text, grammar.words)
    const pending = pendingConfirmRef.current
    if (match && pending && Date.now() < pending.expiresAt && ['yes', 'no', 'confirm', 'cancel'].includes(match.intent)) {
      logLatency(`resposta local "${match.phrase}"`, r.speechStartAt, r.speechEndAt)
      void runLocalIntent(match)
      return
    }
    const awaitingInactivity = inactivityRef.current.asks > 0
    if (match?.intent === 'keep' && (awaitingInactivity || hasWake || now < runningArmedUntilRef.current)) {
      runningArmedUntilRef.current = 0
      void runLocalIntent(match)
      return
    }
    if (match?.intent === 'end' && (hasWake || awaitingInactivity || now < runningArmedUntilRef.current)) {
      runningArmedUntilRef.current = 0
      logLatency('encerrar local (sessão em andamento)', r.speechStartAt, r.speechEndAt)
      void runLocalIntent(match)
      return
    }
    if (hasWake && !match) {
      // Wake word alone: the next few seconds accept "encerrar a sessão".
      runningArmedUntilRef.current = now + 7000
      addAssistant(LOCAL_REPLIES.armed)
    }
  }
  handleLocalResultRef.current = handleLocalResult

  async function submitText(text: string) {
    const value = text.trim()
    if (!value || interpretingRef.current) return
    setStage('conversation')
    const userMessage: Message = { role: 'user', text: value }
    setMessages((m) => [...m, userMessage])
    setInterpreting(true)
    try {
      if (await handleMicCommand(value)) return
      setInterpreting(false)
      if (await routeKbox(value)) return
      setInterpreting(true)
      const response = await kpturiApi.interpret({
        text: value,
        draft: draftRef.current,
        history: toHistory([...messagesRef.current, userMessage]),
      })
      setDraft(response.draft)
      setMissingFields(response.missing_fields)
      addAssistant(response.reply)
      if (response.ready && normalize(value).includes('confirmar')) {
        window.setTimeout(() => setStage('confirm'), 500)
      }
    } catch (error) {
      addAssistant(`Não consegui interpretar no servidor: ${error instanceof Error ? error.message : 'erro desconhecido'}`)
    } finally {
      setInterpreting(false)
    }
  }

  // Transcribe first (the fast dedicated assistant model, no Gemini/TTS),
  // check for a local command (mic rename/mute/list), and only hit the
  // slower interpret+speak path when it isn't one. This keeps the most
  // interactive commands (renaming a mic mid-meeting) near-instant instead
  // of waiting on a Gemini round-trip and reply synthesis every time, and
  // skips re-transcribing the same audio a second time inside /turn.
  async function submitAudio(blob: Blob, timing?: { speechStartAt: number; speechEndAt: number }) {
    if (busyRef.current) {
      queueRef.current.push({ blob, timing })
      return
    }
    busyRef.current = true
    try {
      await processAudio(blob, timing)
    } finally {
      busyRef.current = false
      const next = queueRef.current.shift()
      if (next) void submitAudio(next.blob, next.timing)
    }
  }

  async function processAudio(blob: Blob, timing?: { speechStartAt: number; speechEndAt: number }) {
    const onConfirm = stageRef.current === 'confirm'
    if (!onConfirm) setStage('conversation')
    setInterpreting(true)
    if (setupRef.current) {
      setInterpreting(false)
      await runSetupTurn('', timing, blob)
      return
    }
    const t0 = performance.now()
    try {
      const { text } = await kpturiApi.transcribe(blob)
      const transcribeMs = Math.round(performance.now() - t0)
      const heard = text.trim()
      // Confirm screen: only short commands ("iniciar", "corrigir") are
      // accepted; other speech/noise doesn't close the dialog.
      const localMatch = heard ? matchLocalIntent(heard, wakeGrammarRef.current.words) : null
      if (onConfirm && !localMatch) {
        console.info('[VOICE] ignorado na tela de confirmação:', heard)
        return
      }
      if (heard) {
        setMessages((m) => [...m, { role: 'user', text: heard }])
      }
      if (heard && await handleMicCommand(heard)) return
      if (heard) {
        setInterpreting(false)
        if (await routeKbox(heard, timing)) return
        setInterpreting(true)
      }
      if (localMatch && await runLocalIntent(localMatch)) {
        logLatency(`comando local "${localMatch.phrase}" (texto do servidor)`, timing?.speechStartAt ?? 0, timing?.speechEndAt ?? 0, `transcrição ${transcribeMs} ms`)
        return
      }
      if (!heard) {
        addAssistant('Não entendi, pode repetir?')
        return
      }
      const t1 = performance.now()
      const res = await kpturiApi.assistantRespond(heard, draftRef.current, toHistory(messagesRef.current))
      setDraft(res.draft)
      setMissingFields(res.missing_fields)
      addAssistant(res.reply, res.audio_base64)
      logLatency('servidor (Gemini)', timing?.speechStartAt ?? 0, timing?.speechEndAt ?? 0, `transcrição ${transcribeMs} ms · respond ${Math.round(performance.now() - t1)} ms`)
      if (res.ready && normalize(heard).includes('confirmar')) {
        window.setTimeout(() => setStage('confirm'), 500)
      }
    } catch (error) {
      addAssistant(`Não consegui interpretar no servidor: ${error instanceof Error ? error.message : 'erro desconhecido'}`)
    } finally {
      setInterpreting(false)
    }
  }

  submitTextRef.current = submitText
  submitAudioRef.current = submitAudio

  const patchDraft = useCallback((patch: Partial<AssistantDraft>) => {
    setDraft((d) => ({ ...d, ...patch }))
  }, [])

  const { beginSetup, beginSetupRef, cancelSetup, runSetupTurn, routeKbox } = useKboxSetup({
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
  })

  const { startSession, endSession, endSessionRef } = useMeeting({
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
  })

  function copyGuestLink(link: GuestLink) {
    navigator.clipboard?.writeText(`${link.link_url} — senha: ${link.password}`).catch(() => {})
  }

  const activity: VoiceActivity = connectionChecked && !connected
    ? 'offline'
    : muted
      ? 'muted'
      : interpreting
        ? 'processing'
        : speaking
          ? 'speaking'
          : listenMode === 'command'
            ? 'command'
            : listenMode === 'wake'
              ? 'wake'
              : 'idle'

  // Stable handlers so memoised screens only re-render when their data changes.
  const toggleMuted = useStable(() => setMuted((m) => !m))
  const toggleVoice = useStable(() => setVoiceEnabled((v) => !v))
  const retryConnection = useStable(() => void loadContext())
  const openOrb = useStable(() => (mutedRef.current ? setMuted(false) : setStage('conversation')))
  const onPrompt = useStable((text: string) => void submitText(text))
  const onSubmitText = useStable((text: string) => void submitText(text))
  const onReview = useStable(() => setStage('confirm'))
  const onBackToConversation = useStable(() => setStage('conversation'))
  const onStart = useStable(() => void startSession())
  const onEnd = useStable(() => void endSession())

  // ── Several phones in one session ───────────────────────────────────────────
  async function joinSession(s: ActiveSession) {
    setStarting(true)
    try {
      const phoneId = await meeting.register()
      await mobileApi.join(s.session_id, phoneId)
      setActiveList(null)
      setActiveSessionId(s.session_id)
      setGuestLinks([])
      setDraft({ ...initialDraft, title: s.title })
      setSessionStartedAt(s.started_at ? Date.parse(s.started_at) : Date.now())
      setCanEnd(s.can_end)
      setStage('running')
      await meeting.begin(s.session_id, {
        onEnded: () => window.dispatchEvent(new Event(ENDED_REMOTELY)),
        onError: (message) => addAssistantRef.current(`Atenção na gravação: ${message}`),
      })
      window.dispatchEvent(new Event(RECORDING_STARTED))
      addAssistant(`Você entrou na sessão “${s.title}”. Este celular está gravando como microfone.`)
    } catch (error) {
      addAssistant(`Não consegui entrar na sessão: ${error instanceof Error ? error.message : 'erro desconhecido'}`)
    } finally {
      setStarting(false)
    }
  }

  async function openJoin(): Promise<void> {
    try {
      const list = await mobileApi.activeSessions()
      if (list.length === 1) return void joinSession(list[0])
      if (list.length === 0) addAssistant('Não há sessão em andamento na sua organização.')
      else setActiveList(list)
    } catch (error) {
      addAssistant(`Não consegui listar as sessões: ${error instanceof Error ? error.message : 'erro desconhecido'}`)
    }
  }
  const openJoinRef = useRef(openJoin)
  openJoinRef.current = openJoin

  /** Stop recording on this phone; the session goes on for everyone else. */
  async function leaveSession() {
    await meeting.finish()
    setStage('home')
    setDraft(initialDraft)
    setActiveSessionId('')
    setGuestLinks([])
    setCanEnd(true)
    setMessages([{ role: 'assistant', text: 'Você saiu da sessão. Ela continua para os outros participantes.' }])
  }
  const onLeave = useStable(() => void leaveSession())
  const onJoin = useStable(() => void openJoin())
  const onHub = useStable(() => setHubOpen(true))
  useEffect(() => meeting.onInput((i) => {
    if (shouldShowHubHint(i, hubEnabled(), loadSeenHints())) {
      markHintSeen(i.inputName)
      setHubHint({ name: i.inputName, channels: i.channels })
    }
  }), [])
  // The check needs the mic to itself: pause the wake word while it runs.
  const onMicCheck = useStable(() => { setMuted(true); setMicCheckOpen(true) })

  useEffect(() => {
    const ended = () => {
      setCanEnd(true)
      void endSessionRef.current(true)
    }
    window.addEventListener(ENDED_REMOTELY, ended)
    return () => window.removeEventListener(ENDED_REMOTELY, ended)
  }, [])

  // iPhone: the WebView mic can't share the input with the native recorder,
  // so voice commands pause while the meeting is being recorded.
  const pausedForRecordingRef = useRef(false)
  useEffect(() => {
    const onRecording = () => {
      if (Capacitor.getPlatform() !== 'ios' || mutedRef.current) return
      pausedForRecordingRef.current = true
      setMuted(true)
      addAssistantRef.current('Comandos de voz pausados durante a gravação. Use o menu ⋯ para encerrar.')
    }
    window.addEventListener(RECORDING_STARTED, onRecording)
    return () => window.removeEventListener(RECORDING_STARTED, onRecording)
  }, [])
  useEffect(() => {
    if (stage !== 'running' && pausedForRecordingRef.current) {
      pausedForRecordingRef.current = false
      setMuted(false)
    }
  }, [stage])

  // Wake word and command listening only in the foreground; the meeting keeps
  // recording in the background through the native recorder.
  useEffect(() => {
    let pausedByBackground = false
    const sub = CapApp.addListener('appStateChange', ({ isActive }) => {
      // Kept alive in the background (Android): keep listening and reporting.
      if (backgroundActive()) return
      // Portal: offline while the app is in the background (unless recording).
      if (!isActive && !meeting.active()) void presence.goOffline()
      if (isActive) void presence.start()
      if (!isActive && !mutedRef.current) {
        pausedByBackground = true
        setMuted(true)
      } else if (isActive && pausedByBackground) {
        pausedByBackground = false
        setMuted(false)
      }
    })
    return () => { void sub.then((h) => h.remove()) }
  }, [])
  const onCopyLink = useStable(copyGuestLink)
  const onTouchStart = useStable(() => beginSetup('nova reunião'))
  const onOpenSettings = useStable(() => setSettingsOpen(true))
  const onCloseAdmin = useStable(() => {
    setAdminOpen(false)
    setAdminStart(null)
  })

  const devices = context?.devices ?? EMPTY_DEVICES
  // The opening greeting just repeats the home copy; later replies (e.g.
  // "Sessão encerrada…") are worth echoing under the orb.
  // Switching engines reloads the app so the Vosk model/worker is cleanly
  // started or never loaded — blocked while a session is running.
  const localPreferred = localPreferredRef.current ?? true
  function toggleLocalVoice() {
    if (stage === 'running') return
    try {
      window.localStorage.setItem('kpturi.localVoice', localPreferred ? 'off' : 'on')
    } catch {
      return
    }
    const url = new URL(window.location.href)
    url.searchParams.delete('localVoice')
    window.location.replace(url.toString())
  }

  const lastMessage = messages[messages.length - 1]
  const homeCaption = lastMessage?.role === 'assistant' && lastMessage.text !== WELCOME ? lastMessage.text : ''

  return (
    <main className={`shell ${lowPerf ? 'low-perf' : ''} stage-${stage}`}>
      <div className="ambient ambient-a" />
      <div className="ambient ambient-b" />

      <Topbar
        activity={activity}
        localVoice={localReady && localWakeOkRef.current}
        muted={muted}
        voiceEnabled={voiceEnabled}
        voicePortalOff={context?.voice_enabled === false}
        connected={connected}
        onToggleMuted={toggleMuted}
        onToggleVoice={toggleVoice}
        onRetry={retryConnection}
        localPreferred={localPreferred}
        localToggleDisabled={stage === 'running'}
        onToggleLocal={toggleLocalVoice}
        pendingSegments={outbox.count}
      />

      {connectionChecked && !connected && (
        <div className="alert-bar" role="alert">
          <span>Sem conexão com o servidor KPTURI. Não é possível criar nem iniciar sessões até reconectar.</span>
          <button type="button" onClick={retryConnection}>Tentar agora</button>
        </div>
      )}

      {stage === 'home' && (
        <HomeScreen
          orbMode={orbMode}
          muted={muted}
          levelRef={levelRef}
          lowPerf={lowPerf}
          wakeWord={context?.device_name || context?.wake_word || DEFAULT_KBOX_NAME}
          speechSupported={speechSupported}
          micPermission={micPermission}
          deviceLabel={deviceLabel}
          wakeHeard={wakeHeard}
          caption={homeCaption}
          micHub={micHub}
          hubDeviceId={HUB_DEVICE_ID}
          devices={devices}
          onOrb={openOrb}
          onPrompt={onPrompt}
          onToggleCommand={toggleMuted}
        />
      )}

      {(stage === 'conversation' || stage === 'confirm') && (
        <section className="workspace-grid">
          <ConversationPanel
            messages={messages}
            interpreting={interpreting}
            speaking={speaking}
            listening={listenMode === 'command'}
            muted={muted}
            orbMode={orbMode}
            levelRef={levelRef}
            lowPerf={lowPerf}
            onToggleMuted={toggleMuted}
            onSubmit={onSubmitText}
          />
          {setup ? (
            <SetupPanel setup={setup} />
          ) : (
            <DraftPanel draft={draft} context={context} missingFields={missingFields} onPatch={patchDraft} onReview={onReview} />
          )}
        </section>
      )}

      {stage === 'confirm' && (
        <ConfirmDialog draft={draft} tipoLabel={tipoLabel} starting={starting} onBack={onBackToConversation} onStart={onStart} />
      )}

      {stage === 'running' && (
        <RunningScreen
          title={draft.title}
          startedAt={sessionStartedAt}
          micHub={micHub}
          muted={muted}
          hubDeviceId={HUB_DEVICE_ID}
          devices={devices}
          organizationId={draft.organization_id}
          guestLinks={guestLinks}
          onToggleCommand={toggleMuted}
          onCopyLink={onCopyLink}
        />
      )}
      {!adminOpen && (
        <MoreMenu
          running={stage === 'running'}
          canEnd={canEnd}
          onStart={onTouchStart}
          onEnd={onEnd}
          onLeave={canEnd ? undefined : onLeave}
          onJoin={onJoin}
          onHub={onHub}
          onMicCheck={onMicCheck}
          onCall={callRecordingAvailable() ? () => setCallOpen(true) : undefined}
          onSessions={() => setSessionsOpen(true)}
          onSettings={onOpenSettings}
        />
      )}
      {hubHint && !hubOpen && (
        <div className="hub-hint glass" role="status">
          <p>{hubHintText(hubHint.channels)}</p>
          <div className="app-settings-actions">
            <button type="button" onClick={() => { setHubHint(null); setHubOpen(true) }}>Abrir Hub</button>
            <button type="button" onClick={() => setHubHint(null)}>Agora não</button>
          </div>
        </div>
      )}
      {hubOpen && <HubChannels onClose={() => setHubOpen(false)} />}
      {sessionsOpen && <MySessionsSheet onClose={() => setSessionsOpen(false)} />}
      {callOpen && <CallSheet onClose={() => setCallOpen(false)} />}
      {sharedAsk && <SharedMicSheet inputName={sharedAsk.inputName} onDone={(a) => { sharedAsk.resolve(a); setSharedAsk(null) }} />}
      {micCheckOpen && <MicCheckSheet onClose={() => { setMicCheckOpen(false); setMuted(false) }} />}
      {batteryAsk && <BatteryPrompt onClose={() => setBatteryAsk(false)} />}
      {settingsOpen && (
        <AppSettings
          organizationName={context?.organizations.find((o) => o.id === draft.organization_id)?.name ?? ''}
          pending={outbox.count}
          running={stage === 'running'}
          onHub={() => setHubOpen(true)}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {activeList && (
        <ActiveSessions sessions={activeList} busy={starting} onJoin={(s) => void joinSession(s)} onClose={() => setActiveList(null)} />
      )}
      {setup?.step === 'confirmar' && readyHiddenFor !== setup.participants.length + (setup.quantidade ?? 0) * 100 && (
        <ReadyModal
          setup={setup}
          busy={starting || interpreting}
          onStart={() => void runSetupTurn('iniciar')}
          onFix={() => {
            setReadyHiddenFor(setup.participants.length + (setup.quantidade ?? 0) * 100)
            addAssistant('Diga o que quer corrigir, por exemplo: “na verdade são cinco participantes”.')
          }}
        />
      )}
      {adminOpen && (
        <AdminDialog
          deviceId={KBOX_DEVICE_ID}
          deviceName={context?.device_name || context?.wake_word || DEFAULT_KBOX_NAME}
          connected={connected}
          offlineSecret={context?.offline_admin ?? cachedOfflineSecret()}
          start={adminStart}
          hub={micHub}
          onClose={onCloseAdmin}
          onDeviceUpdated={retryConnection}
        />
      )}
      {voiceDebug && debugLine && <div className="voice-debug" aria-hidden="true">{debugLine}</div>}
    </main>
  )
}

export default App
