import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import { kpturiApi, type VoiceTuning } from '../lib/api'
import { LOCAL_REPLIES } from '../lib/localIntents'
import type { Ref, Stage } from '../lib/appHelpers'

/**
 * Spoken replies: server TTS (with a small in-memory cache of fixed phrases),
 * browser speechSynthesis fallback, stop/interrupt, pre-warming of the fixed
 * replies and voice barge-in. Behavior is identical to the code that used to
 * live inline in App.tsx — refs are passed in (not values) because the
 * capture loops read them asynchronously.
 */
export function useSpeech({
  voiceEnabled,
  voiceEnabledRef,
  connected,
  voiceTuningRef,
  muted,
  stage,
  lowPerf,
  levelRef,
}: {
  voiceEnabled: boolean
  voiceEnabledRef: Ref<boolean>
  connected: boolean
  voiceTuningRef: Ref<VoiceTuning>
  muted: boolean
  stage: Stage
  lowPerf: boolean
  levelRef: Ref<number>
}) {
  const [speaking, setSpeaking] = useState(false)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const sayGenRef = useRef(0)
  const speakCacheRef = useRef(new Map<string, Blob>())
  // performance.now() when the reply audio actually started playing (barge-in echo baseline).
  const playingSinceRef = useRef(0)

  function pickBrowserVoice(): SpeechSynthesisVoice | null {
    const voices = window.speechSynthesis?.getVoices() ?? []
    const preferred = (import.meta.env.VITE_TTS_VOICE ?? '').toLowerCase()
    return (
      voices.find((v) => preferred && v.name.toLowerCase().includes(preferred)) ??
      voices.find((v) => v.lang === 'pt-BR') ??
      voices.find((v) => v.lang?.toLowerCase().startsWith('pt')) ??
      null
    )
  }

  // Stop any reply in progress (server audio, pending synthesis request or
  // browser speechSynthesis) — used when voice gets turned off.
  const stopSpeaking = useCallback(() => {
    sayGenRef.current += 1
    window.speechSynthesis?.cancel()
    const audio = audioRef.current
    audio?.pause()
    if (audio?.src.startsWith('blob:')) URL.revokeObjectURL(audio.src)
    audioRef.current = null
    setSpeaking(false)
  }, [])

  useEffect(() => {
    if (!voiceEnabled) stopSpeaking()
  }, [voiceEnabled, stopSpeaking])

  function speakFallback(text: string) {
    if (!('speechSynthesis' in window)) {
      setSpeaking(false)
      return
    }
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = 'pt-BR'
    const voice = pickBrowserVoice()
    if (voice) utterance.voice = voice
    utterance.rate = 1.0
    utterance.onstart = () => {
      playingSinceRef.current = performance.now()
      setSpeaking(true)
    }
    utterance.onend = () => setSpeaking(false)
    utterance.onerror = () => setSpeaking(false)
    window.speechSynthesis.speak(utterance)
  }

  function playAudioUrl(url: string) {
    const gen = sayGenRef.current
    const audio = new Audio(url)
    audioRef.current = audio
    audio.onplaying = () => {
      if (gen === sayGenRef.current) playingSinceRef.current = performance.now()
    }
    const done = () => {
      if (gen === sayGenRef.current) setSpeaking(false)
      if (url.startsWith('blob:')) URL.revokeObjectURL(url)
    }
    audio.onended = done
    audio.onerror = done
    audio.play().catch(done)
  }

  // Spoken replies come pre-synthesized from the server (Google Cloud TTS,
  // natural pt-BR voice). When audio isn't available — TTS disabled or the
  // request failed — fall back to the best pt-BR browser voice.
  function say(text: string, audioBase64?: string | null) {
    if (!voiceEnabledRef.current) return
    window.speechSynthesis?.cancel()
    audioRef.current?.pause()
    const gen = ++sayGenRef.current
    // Mark as speaking right away so the mic stays paused while audio is
    // fetched/decoded — otherwise it can pick up the assistant's own voice.
    setSpeaking(true)
    playingSinceRef.current = 0
    if (audioBase64) {
      playAudioUrl(`data:audio/mpeg;base64,${audioBase64}`)
      return
    }
    // Short fixed phrases ("Oi! Pode falar…", "Não entendi…") repeat all the
    // time — synthesize each once and replay it from memory (no network
    // round-trip, no server TTS cost) the next time.
    const cache = speakCacheRef.current
    const cached = cache.get(text)
    const request = cached ? Promise.resolve(cached) : kpturiApi.speak(text)
    request
      .then((blob) => {
        if (text.length <= 80 && !cache.has(text)) {
          if (cache.size >= 48) cache.delete(cache.keys().next().value as string)
          cache.set(text, blob)
        }
        if (gen !== sayGenRef.current) return
        playAudioUrl(URL.createObjectURL(blob))
      })
      .catch(() => {
        if (gen === sayGenRef.current) speakFallback(text)
      })
  }

  // Pre-synthesize the fixed replies (local commands, greeting) once the
  // server answers, so a local command speaks with no network round-trip.
  const prewarmedRef = useRef(false)
  useEffect(() => {
    if (!connected || prewarmedRef.current) return
    prewarmedRef.current = true
    const phrases = [
      ...Object.values(LOCAL_REPLIES),
      voiceTuningRef.current.greeting_text,
      'Não entendi, pode repetir?',
    ]
    let cancelled = false
    const id = window.setTimeout(async () => {
      const cache = speakCacheRef.current
      for (const text of phrases) {
        if (cancelled) return
        if (cache.has(text) || text.length > 80) continue
        try {
          cache.set(text, await kpturiApi.speak(text))
        } catch {
          // TTS unavailable now — say() synthesizes on demand later.
        }
      }
    }, 4000)
    return () => {
      cancelled = true
      window.clearTimeout(id)
    }
  }, [connected])

  // Barge-in: someone starts talking while the KBOX is speaking → it stops and
  // listens. The reply's own echo is measured during its first 600 ms of
  // playback; only a clearly louder voice (sustained ~300 ms) interrupts.
  // Off with localStorage kpturi.bargeIn = "off".
  useEffect(() => {
    if (!speaking || muted || (stage !== 'conversation' && stage !== 'home')) return
    try {
      if (window.localStorage.getItem('kpturi.bargeIn') === 'off') return
    } catch {
      /* default on */
    }
    let echo = 0
    let above = 0
    const step = lowPerf ? 200 : 50
    const id = window.setInterval(() => {
      const since = playingSinceRef.current
      if (!since) return
      const level = levelRef.current
      const elapsed = performance.now() - since
      if (elapsed < 600) {
        echo = Math.max(echo, level)
        return
      }
      const threshold = Math.max(echo * 2.2, voiceTuningRef.current.vad_speech_rms * 4)
      if (level > threshold) {
        above += step
        if (above >= 300) {
          console.info('[VOICE] barge-in: interrompendo a fala para ouvir')
          window.clearInterval(id)
          stopSpeaking()
        }
      } else {
        above = 0
      }
    }, step)
    return () => window.clearInterval(id)
  }, [speaking, muted, stage, lowPerf, levelRef, stopSpeaking])


  return { speaking, say, stopSpeaking, playingSinceRef }
}
