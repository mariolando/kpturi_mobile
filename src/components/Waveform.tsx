import { memo } from 'preact/compat'
import { useEffect, useMemo, useRef } from 'preact/hooks'
import type { RefObject } from 'preact'

type Tone = 'idle' | 'wake' | 'command' | 'thinking'

/**
 * Same visual language as the KPTURI meet waveform: bell-shaped bar envelope
 * with a sky → lavender → coral gradient, a soft glow behind the bars and
 * a hairline across the middle.
 *
 * Reads the mic amplitude from `levelRef` inside a single rAF loop and writes
 * bar heights straight to the DOM — no component re-render per frame. The loop
 * skips DOM writes when nothing visibly changed (quantised heights/opacity),
 * never reads layout per frame (height comes from a ResizeObserver) and sleeps
 * while the page is hidden.
 */
function WaveformImpl({
  levelRef,
  tone = 'idle',
  bars = 24,
  compact = false,
  throttleMs = 33,
}: {
  levelRef: RefObject<number>
  tone?: Tone
  bars?: number
  compact?: boolean
  /** Minimum time between rendered frames. Default 33ms (~30fps) to save CPU on low-end devices. */
  throttleMs?: number
}) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const glowRef = useRef<HTMLDivElement | null>(null)
  const barsRef = useRef<Array<HTMLSpanElement | null>>([])
  const toneRef = useRef<Tone>(tone)
  useEffect(() => {
    toneRef.current = tone
  }, [tone])

  const shape = useMemo(
    () => Array.from({ length: bars }, (_, i) => Math.sin((i / Math.max(1, bars - 1)) * Math.PI)),
    [bars],
  )
  const colors = useMemo(
    () =>
      Array.from({ length: bars }, (_, i) => {
        const t = i / Math.max(1, bars - 1)
        return t < 0.5
          ? `color-mix(in oklab, var(--sky) ${(1 - t * 2) * 100}%, var(--lavender))`
          : `color-mix(in oklab, var(--lavender) ${(1 - (t - 0.5) * 2) * 100}%, var(--coral))`
      }),
    [bars],
  )

  useEffect(() => {
    const root = rootRef.current
    if (!root) return

    const history = new Array<number>(bars).fill(0)
    const lastH = new Array<number>(bars).fill(-1)
    const lastO = new Array<number>(bars).fill(-1)
    let lastGlow = -1
    let height = root.clientHeight
    let raf = 0
    let running = true
    let lastFrame = performance.now()

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { height = root.clientHeight }) : null
    ro?.observe(root)

    function frame(now: number) {
      if (!running) return
      raf = requestAnimationFrame(frame)
      if (now - lastFrame < throttleMs) return
      const dt = Math.min(3, (now - lastFrame) / 16.7) // normalize to ~60fps steps
      lastFrame = now

      const active = toneRef.current !== 'idle'
      const raw = Math.min(1, (levelRef.current ?? 0) * 5)
      const prev = history[bars - 1] ?? 0
      // attack fast, release slow — springy feel like framer-motion's springs
      const k = raw > prev ? 0.5 : 0.12
      const level = prev + (raw - prev) * Math.min(1, k * dt)

      history.shift()
      history.push(level)

      // Even when idle, let the raw mic level nudge the bars a little so the
      // operator can visually confirm the microphone is actually picking up
      // sound (useful for debugging/placement without opening devtools).
      const amp = height * (active ? (compact ? 0.85 : 0.9) : 0.35)
      for (let i = 0; i < bars; i += 1) {
        const el = barsRef.current[i]
        if (!el) continue
        const s = shape[i]
        const idle = 3 + s * 5
        const amplitude = level * s + history[i] * (1 - s)
        const h = Math.round(Math.max(3, idle + amplitude * s * amp) * 2) / 2
        if (h !== lastH[i]) {
          lastH[i] = h
          el.style.height = `${h}px`
        }
        const o = Math.round((active ? 0.65 + amplitude * 0.35 : 0.4 + amplitude * 0.3) * 50) / 50
        if (o !== lastO[i]) {
          lastO[i] = o
          el.style.opacity = String(o)
        }
      }

      const g = Math.round((active ? 0.22 + level * 0.4 : 0.15 + level * 0.2) * 50) / 50
      if (g !== lastGlow && glowRef.current) {
        lastGlow = g
        glowRef.current.style.opacity = String(g)
      }
    }

    function onVisibilityChange() {
      if (document.hidden) {
        cancelAnimationFrame(raf)
      } else {
        lastFrame = performance.now()
        cancelAnimationFrame(raf)
        raf = requestAnimationFrame(frame)
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    if (!document.hidden) raf = requestAnimationFrame(frame)
    return () => {
      running = false
      cancelAnimationFrame(raf)
      ro?.disconnect()
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [levelRef, bars, compact, throttleMs, shape])

  return (
    <div ref={rootRef} className={`waveform ${compact ? 'compact' : ''}`}>
      <div ref={glowRef} className="waveform-glow" />
      <div className="waveform-bars">
        {colors.map((color, i) => (
          <span
            key={i}
            ref={(el) => {
              barsRef.current[i] = el
            }}
            className="waveform-bar"
            style={{ background: color }}
          />
        ))}
      </div>
      <span className="waveform-hairline" />
    </div>
  )
}

export const Waveform = memo(WaveformImpl)
