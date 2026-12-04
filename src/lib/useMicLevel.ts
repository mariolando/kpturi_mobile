import { pageHidden } from './background'
import { useEffect, useRef, useState } from 'preact/hooks'

/**
 * Keeps a persistent microphone stream open for the lifetime of the app and
 * exposes the current input level (0..1) through a ref, updated on a throttled
 * interval. Using a ref (instead of state) avoids a React re-render on every
 * sample — consumers (e.g. <Waveform />) read it directly inside their own
 * rAF loop.
 *
 * On Raspberry Pi 4 we throttle updates to ~20fps and suspend the audio
 * context while the page is hidden, reducing CPU contention with the browser's
 * Web Speech recognizer which also holds the mic.
 */
const COMMAND_MIC = { echoCancellation: true, noiseSuppression: true, autoGainControl: false }

export function useMicLevel({
  disabled = false,
  sampleIntervalMs = 50,
  deviceId,
  paused = false,
}: { disabled?: boolean; sampleIntervalMs?: number; deviceId?: string; paused?: boolean } = {}) {
  const levelRef = useRef(0)
  // Shared with the voice-capture pipeline so the mic is opened (and decoded)
  // once instead of once per consumer.
  const streamRef = useRef<MediaStream | null>(null)
  const ctxRef = useRef<AudioContext | null>(null)
  // The level is only consumed by on-screen waveforms; skip the RMS work
  // while none is visible (confirm / running screens).
  const pausedRef = useRef(paused)
  useEffect(() => {
    pausedRef.current = paused
  }, [paused])
  const [permission, setPermission] = useState<'pending' | 'granted' | 'denied'>(disabled ? 'denied' : 'pending')
  const [deviceLabel, setDeviceLabel] = useState('')

  useEffect(() => {
    if (disabled) return

    let audioCtx: AudioContext | null = null
    let analyser: AnalyserNode | null = null
    let source: MediaStreamAudioSourceNode | null = null
    let stream: MediaStream | null = null
    let interval = 0
    let cancelled = false

    async function start() {
      try {
        console.log('[MIC] Requesting microphone...')
        stream = await navigator.mediaDevices.getUserMedia({
          // Browser echo cancellation: the KBOX's own voice coming out of the
          // speaker is removed from the command mic (reliable barge-in).
          audio: deviceId ? { deviceId: { exact: deviceId }, ...COMMAND_MIC } : COMMAND_MIC,
        })
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        streamRef.current = stream
        const tracks = stream.getAudioTracks()
        console.log('[MIC] Microphone granted, tracks:', tracks.map((t) => t.label))
        setDeviceLabel(tracks[0]?.label || 'Microfone padrão')
        setPermission('granted')
        audioCtx = new AudioContext()
        ctxRef.current = audioCtx
        analyser = audioCtx.createAnalyser()
        // Smaller fftSize keeps the RMS loop cheap on low-end CPUs.
        analyser.fftSize = 256
        analyser.smoothingTimeConstant = 0.75
        source = audioCtx.createMediaStreamSource(stream)
        source.connect(analyser)
        const data = new Uint8Array(analyser.frequencyBinCount)

        const tick = () => {
          if (pausedRef.current || pageHidden()) return
          analyser!.getByteTimeDomainData(data)
          let sum = 0
          for (let i = 0; i < data.length; i += 1) {
            const v = (data[i] - 128) / 128
            sum += v * v
          }
          levelRef.current = Math.sqrt(sum / data.length)
        }
        interval = window.setInterval(tick, sampleIntervalMs)
      } catch (err) {
        console.error('[MIC] Microphone error:', err)
        if (!cancelled) setPermission('denied')
      }
    }

    function suspendIfHidden() {
      if (pageHidden()) {
        audioCtx?.suspend().catch(() => {})
      } else {
        audioCtx?.resume().catch(() => {})
      }
    }

    start()
    document.addEventListener('visibilitychange', suspendIfHidden)

    return () => {
      cancelled = true
      streamRef.current = null
      ctxRef.current = null
      document.removeEventListener('visibilitychange', suspendIfHidden)
      window.clearInterval(interval)
      source?.disconnect()
      analyser?.disconnect()
      audioCtx?.close().catch(() => {})
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [disabled, sampleIntervalMs, deviceId])

  return { levelRef, permission, deviceLabel, streamRef, ctxRef }
}
