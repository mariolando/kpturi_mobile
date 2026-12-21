import { webMicSuspended } from '../lib/webMic'
import { assistantInputId, nativeChunkDeps, refreshAssistantSource } from '../lib/assistantMic'
import { recordNativeChunk } from '../lib/nativeChunk'
import { useCallback, useRef } from 'preact/hooks'
import type { VoiceTuning } from '../lib/api'
import type { ChunkResult, Ref } from '../lib/appHelpers'

/**
 * Mic capture for the voice loops: one MediaRecorder chunk with VAD (stops
 * shortly after speech ends). Moved out of App.tsx without changes — all
 * shared state is passed as refs so the async loops never read stale values.
 */
export function useListening({
  sharedStreamRef,
  sharedCtxRef,
  micStreamRef,
  assistantMicIdRef,
  listenGenRef,
  chunkAbortRef,
  voiceTuningRef,
  levelRef,
}: {
  sharedStreamRef: Ref<MediaStream | null>
  sharedCtxRef: Ref<AudioContext | null>
  micStreamRef: Ref<MediaStream | null>
  assistantMicIdRef: Ref<string | undefined>
  listenGenRef: Ref<number>
  chunkAbortRef: Ref<(() => void) | null>
  voiceTuningRef: Ref<VoiceTuning>
  levelRef: Ref<number>
}) {
  const audioCtxRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const analyserStreamRef = useRef<MediaStream | null>(null)
  const analyserSourceRef = useRef<MediaStreamAudioSourceNode | null>(null)
  const analyserCtxRef = useRef<AudioContext | null>(null)

  // Analyser node fed by the mic stream — used for voice-activity detection
  // so recording stops as soon as the operator finishes speaking instead of
  // always waiting the full chunk duration. When the stream is the shared one
  // from useMicLevel the analyser lives in that AudioContext (one context and
  // one decoded stream for the whole app).
  const getAnalyser = useCallback((stream: MediaStream, ctx: AudioContext): AnalyserNode => {
    if (!analyserRef.current || analyserStreamRef.current !== stream || analyserCtxRef.current !== ctx) {
      analyserSourceRef.current?.disconnect()
      analyserRef.current?.disconnect()
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 2048
      const source = ctx.createMediaStreamSource(stream)
      source.connect(analyser)
      analyserRef.current = analyser
      analyserSourceRef.current = source
      analyserStreamRef.current = stream
      analyserCtxRef.current = ctx
    }
    return analyserRef.current
  }, [])

  // Voice capture: records with MediaRecorder while monitoring the mic level.
  // Stops early once speech is followed by ~1s of silence (VAD), so short
  // commands don't wait for the full window. Each chunk is then sent to the
  // server — /assistant/transcribe for wake-word detection, /assistant/turn
  // for commands. The browser SpeechRecognition API is not used — it requires
  // Google API keys that the unbranded Debian Chromium does not ship.
  const recordChunk = useCallback(
    async (maxMs: number): Promise<ChunkResult> => {
      // "Assistente ouve pelo microfone externo": the WebView cannot open USB
      // inputs, so the native recorder captures this chunk.
      const inputId = assistantInputId()
      if ((await refreshAssistantSource()) === 'native-external' && (assistantInputId() ?? inputId)) {
        const tuning = voiceTuningRef.current
        return recordNativeChunk(nativeChunkDeps, {
          maxMs,
          inputId: assistantInputId()!,
          vad: { speechRms: tuning.vad_speech_rms, minPeakRms: tuning.vad_min_peak_rms, silenceMs: Math.min(tuning.vad_silence_ms, 700) },
          onLevel: (rms) => { levelRef.current = rms },
          registerAbort: (abort) => { chunkAbortRef.current = abort },
        })
      }
      // Prefer the stream the level meter already holds open.
      const shared = sharedStreamRef.current
      const sharedCtx = sharedCtxRef.current
      const useShared = Boolean(
        shared && sharedCtx && shared.getAudioTracks().some((t) => t.readyState === 'live'),
      )
      if (webMicSuspended()) {
        // An external mic is recording: never reopen the phone's mic here.
        micStreamRef.current?.getTracks().forEach((t) => t.stop())
        micStreamRef.current = null
        throw new Error('mic suspended')
      }
      if (!useShared && !micStreamRef.current) {
        const id = assistantMicIdRef.current
        try {
          micStreamRef.current = await navigator.mediaDevices.getUserMedia({
            audio: id ? { deviceId: { exact: id }, echoCancellation: true, noiseSuppression: true, autoGainControl: false } : { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
          })
        } catch (error) {
          // The pinned command mic couldn't be opened (unplugged, or the
          // browser refused it) — fall back to the system default instead of
          // leaving the assistant deaf.
          if (!id) throw error
          console.warn('[MIC] command mic unavailable, falling back to default input', error)
          micStreamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true })
        }
      }
      // A stream whose track ended (mic unplugged / re-pinned) can't record.
      if (!useShared && micStreamRef.current!.getAudioTracks().every((t) => t.readyState === 'ended')) {
        micStreamRef.current = null
        throw new Error('mic stream ended')
      }
      if (useShared && micStreamRef.current) {
        // A fallback stream opened while the shared one was restarting.
        micStreamRef.current.getTracks().forEach((t) => t.stop())
        micStreamRef.current = null
      }
      const stream = useShared ? shared! : micStreamRef.current!
      if (!audioCtxRef.current && !useShared) audioCtxRef.current = new AudioContext()
      const ctx = useShared ? sharedCtx! : audioCtxRef.current!
      // A suspended AudioContext (autoplay policy) makes the analyser read
      // zeros forever — speechStarted never flips true and every chunk waits
      // the full maxMs. Resume before recording so the VAD actually works.
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {})
      }
      return new Promise((resolve, reject) => {
        const rec = new MediaRecorder(stream)
        const parts: Blob[] = []
        const gen = listenGenRef.current
        const analyser = getAnalyser(stream, ctx)
        const buf = new Float32Array(analyser.fftSize)
        const startedAt = performance.now()
        let speechFrames = 0
        let peakRms = 0
        let speechStarted = false
        let lastSpeechAt = 0
        let firstSpeechAt = 0
        // Tuned in the portal (voice_tuning); defaults: 0.015 RMS and 650ms.
        // Shorter silence window than a natural pause-mid-sentence would
        // need feels laggy; much longer makes every command feel slow to
        // close out.
        const tuning = voiceTuningRef.current
        const SPEECH_RMS = tuning.vad_speech_rms
        const SILENCE_MS = tuning.vad_silence_ms
        const MIN_PEAK_RMS = tuning.vad_min_peak_rms
        const MIN_MS = 450
        rec.ondataavailable = (e) => {
          if (e.data.size) parts.push(e.data)
        }
        rec.onstop = () =>
          resolve({
            blob: new Blob(parts, { type: rec.mimeType || 'audio/webm' }),
            // A chunk that never rose above the noise floor is silence — the
            // caller skips uploading it instead of paying a transcription
            // round-trip every few seconds all day long.
            heardSpeech: speechStarted || peakRms > MIN_PEAK_RMS,
            speechStartAt: firstSpeechAt,
            speechEndAt: lastSpeechAt,
          })
        rec.onerror = () => reject(new Error('media recorder error'))
        rec.start()
        const finish = () => {
          window.clearInterval(timer)
          if (chunkAbortRef.current === finish) chunkAbortRef.current = null
          if (rec.state !== 'inactive') rec.stop()
        }
        // Lets a local (Vosk) command hit close the chunk right away.
        chunkAbortRef.current = finish
        const timer = window.setInterval(() => {
          if (gen !== listenGenRef.current || rec.state === 'inactive') {
            finish()
            return
          }
          const now = performance.now()
          if (now - startedAt >= maxMs) {
            finish()
            return
          }
          analyser.getFloatTimeDomainData(buf)
          let sum = 0
          for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i]
          const rms = Math.sqrt(sum / buf.length)
          if (rms > peakRms) peakRms = rms
          if (rms > SPEECH_RMS) {
            speechFrames++
            if (!firstSpeechAt) firstSpeechAt = now
            lastSpeechAt = now
            if (speechFrames >= 3) speechStarted = true
          } else {
            speechFrames = 0
          }
          if (speechStarted && now - lastSpeechAt > SILENCE_MS && now - startedAt > MIN_MS) finish()
        }, 30)
      })
    },
    [getAnalyser, sharedStreamRef, sharedCtxRef],
  )

  return { recordChunk }
}
