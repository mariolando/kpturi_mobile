import { useEffect, useMemo, useState } from 'preact/hooks'
import type { LocalVoiceEngine, LocalResult, LocalVoiceStatus } from '../lib/localVoice'
import type { VoiceTuning } from '../lib/api'
import { INTENT_PHRASES, buildWakeGrammar, commandGrammar, type WakeGrammar } from '../lib/localIntents'
import { EMPTY_WAKE, type ListenMode, type Ref, type Stage } from '../lib/appHelpers'

/**
 * Offline recognizer (Vosk) lifecycle: model load, wake/command/running
 * grammars, attaching to the shared mic stream and routing results to the
 * caller's handler (through a ref, so it is always the latest closure).
 */
export function useLocalVoice({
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
  localDisabled,
}: {
  localEngineRef: Ref<LocalVoiceEngine | null>
  wakeWordSetting: string
  voiceTuningRef: Ref<VoiceTuning>
  sharedStreamRef: Ref<MediaStream | null>
  sharedCtxRef: Ref<AudioContext | null>
  stage: Stage
  listenMode: ListenMode
  muted: boolean
  speaking: boolean
  wakeGrammarRef: Ref<WakeGrammar>
  localWakeOkRef: Ref<boolean>
  handleLocalResultRef: Ref<(r: LocalResult) => void>
  /** The assistant listens through the native recorder: Vosk (WebView mic) stays off. */
  localDisabled: boolean
}) {
  const [localStatus, setLocalStatus] = useState<LocalVoiceStatus>('idle')
  // ---- Local recognizer (Vosk) lifecycle -----------------------------------
  // Load after the first paint, in the background (worker + IndexedDB cache).
  useEffect(() => {
    const engine = localEngineRef.current!
    const off = engine.onStatus(setLocalStatus)
    const id = window.setTimeout(() => void engine.load(), 1500)
    return () => {
      off()
      window.clearTimeout(id)
    }
  }, [])
  useEffect(() => () => localEngineRef.current?.dispose(), [])

  const localReady = localStatus === 'ready'
  // Rebuilt (and the recognizer recreated) whenever the portal changes the
  // wake word.
  const wakeGrammar = useMemo(
    () => (localReady ? buildWakeGrammar(wakeWordSetting, localEngineRef.current?.vocab ?? undefined) : EMPTY_WAKE),
    [localReady, wakeWordSetting],
  )
  const commandPhrases = useMemo(
    () => (localReady ? commandGrammar(localEngineRef.current?.vocab ?? undefined) : []),
    [localReady],
  )
  // During a running session only "<wake word> encerrar a sessão" (and the
  // sim/não answer) are listened for, locally — never sent to the server.
  const runningPhrases = useMemo(() => {
    if (!localReady || !wakeGrammar.phrases.length) return []
    const vocab = localEngineRef.current?.vocab
    const endPhrases = INTENT_PHRASES.end.filter((p) => !vocab || p.split(' ').every((w) => vocab.has(w)))
    const answers = [...INTENT_PHRASES.yes, ...INTENT_PHRASES.no, ...INTENT_PHRASES.keep, 'confirmo', 'cancelar']
    const prefixed = wakeGrammar.phrases.filter((p) => p.includes(' ')).slice(0, 8)
    const combos = prefixed.flatMap((w) => endPhrases.map((e) => `${w} ${e}`))
    return [...new Set([...wakeGrammar.phrases, ...endPhrases, ...combos, ...answers]), '[unk]']
  }, [localReady, wakeGrammar])
  wakeGrammarRef.current = wakeGrammar
  localWakeOkRef.current = localReady && wakeGrammar.phrases.length > 0
  // (No wake phrase survives the vocabulary filter → the server keeps doing
  // the wake word; commands still run locally.)

  // Attach to the shared mic stream (it is reopened when the mic changes).
  useEffect(() => {
    if (!localReady) return
    const engine = localEngineRef.current!
    engine.setVadThreshold(voiceTuningRef.current.vad_speech_rms)
    const sync = () => engine.attach(sharedStreamRef.current, sharedCtxRef.current)
    sync()
    const id = window.setInterval(sync, 1000)
    return () => window.clearInterval(id)
  }, [localReady, sharedStreamRef, sharedCtxRef])

  // Which grammar runs (if any). Off while muted / speaking (the assistant's
  // own voice) / outside the listening stages; the engine also skips audio
  // while the tab is hidden.
  useEffect(() => {
    const engine = localEngineRef.current!
    if (!localReady) return
    let phrases: string[] = []
    if (!muted && !speaking && !localDisabled) {
      if (stage === 'home' && listenMode === 'wake' && wakeGrammar.phrases.length) phrases = [...wakeGrammar.phrases, '[unk]']
      else if ((stage === 'conversation' || stage === 'confirm') && listenMode === 'command') phrases = commandPhrases
      else if (stage === 'running') phrases = runningPhrases
    }
    if (phrases.length) {
      engine.setGrammar(phrases)
      engine.setActive(true)
    } else {
      engine.setActive(false)
    }
  }, [localReady, stage, listenMode, muted, speaking, localDisabled, wakeGrammar, commandPhrases, runningPhrases])

  useEffect(() => localEngineRef.current!.onResult((r) => handleLocalResultRef.current(r)), [])


  return { localReady, wakeGrammar }
}
