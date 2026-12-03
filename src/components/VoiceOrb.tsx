import { memo } from 'preact/compat'
import { useEffect, useRef } from 'preact/hooks'
import type { RefObject } from 'preact'

export type OrbMode = 'idle' | 'wake' | 'listening' | 'thinking' | 'speaking' | 'muted' | 'heard'

type RGB = [number, number, number]
type Palette = { hi: RGB; mid: RGB; deep: RGB; auraA: RGB; auraB: RGB; glow: RGB }

/* Colours derived from the app theme (App.css :root) — violet core
   (--primary / --primary-dark), lavender highlights, sky + coral (peach)
   auras. Each state only shifts the mix; the palette never leaves the theme. */
const PALETTES: Record<OrbMode, Palette> = {
  idle: {
    hi: [248, 245, 255], mid: [176, 152, 250], deep: [118, 64, 220],
    auraA: [165, 216, 255], auraB: [255, 183, 168], glow: [150, 110, 246],
  },
  wake: {
    hi: [250, 247, 255], mid: [167, 139, 250], deep: [109, 40, 217],
    auraA: [165, 216, 255], auraB: [255, 183, 168], glow: [139, 92, 246],
  },
  listening: {
    hi: [255, 255, 255], mid: [150, 112, 250], deep: [91, 33, 182],
    auraA: [140, 200, 255], auraB: [255, 172, 188], glow: [124, 58, 237],
  },
  thinking: {
    hi: [242, 237, 255], mid: [139, 92, 246], deep: [76, 29, 149],
    auraA: [196, 181, 253], auraB: [140, 200, 255], glow: [109, 40, 217],
  },
  speaking: {
    hi: [255, 250, 252], mid: [172, 132, 250], deep: [109, 40, 217],
    auraA: [255, 172, 152], auraB: [165, 216, 255], glow: [186, 120, 250],
  },
  muted: {
    hi: [247, 246, 250], mid: [200, 196, 212], deep: [140, 134, 158],
    auraA: [222, 218, 232], auraB: [212, 208, 224], glow: [168, 162, 186],
  },
  heard: {
    hi: [255, 255, 255], mid: [190, 160, 255], deep: [124, 58, 237],
    auraA: [255, 183, 168], auraB: [165, 216, 255], glow: [255, 150, 140],
  },
}

/** How "awake" the orb looks per state (bar ring, deformation, glow). */
const ACTIVITY: Record<OrbMode, number> = {
  idle: 0.18, wake: 0.3, listening: 1, thinking: 0.6, speaking: 0.9, muted: 0, heard: 1,
}

/** How much the live mic level drives the orb in each state. */
const MIC_GAIN: Record<OrbMode, number> = {
  idle: 0.4, wake: 0.55, listening: 1, thinking: 0, speaking: 0, muted: 0, heard: 1,
}

/** Inner aurora rotation speed per state. */
const SPIN: Record<OrbMode, number> = {
  idle: 0.45, wake: 0.6, listening: 1.2, thinking: 2.8, speaking: 1.5, muted: 0.2, heard: 1.6,
}

const HIST = 64

/** Plausible speech envelope for the assistant's own voice (TTS output is not
 *  routed through an analyser): ~4 syllables/s, word-level swell and short
 *  phrase pauses. */
function speechEnvelope(t: number) {
  const syl = Math.max(0, Math.sin(t * 2 * Math.PI * 3.7 + Math.sin(t * 1.9) * 1.6))
  const word = 0.55 + 0.45 * Math.sin(t * 2 * Math.PI * 0.9 + 1.3)
  const phrase = Math.sin(t * 2 * Math.PI * 0.21) > -0.8 ? 1 : 0.12
  return Math.min(1, (0.12 + 0.88 * Math.pow(syl, 0.7) * word) * phrase)
}

const rgba = (c: RGB, a: number) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a < 0 ? 0 : a > 1 ? 1 : a.toFixed(3)})`
const mix = (a: RGB, b: RGB, k: number): RGB => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]

function lerpPalette(cur: Palette, target: Palette, k: number) {
  for (const key of Object.keys(cur) as Array<keyof Palette>) {
    const c = cur[key]
    const t = target[key]
    c[0] += (t[0] - c[0]) * k
    c[1] += (t[1] - c[1]) * k
    c[2] += (t[2] - c[2]) * k
  }
}

function clonePalette(p: Palette): Palette {
  return {
    hi: [...p.hi], mid: [...p.mid], deep: [...p.deep], auraA: [...p.auraA], auraB: [...p.auraB], glow: [...p.glow],
  }
}

type Ripple = { born: number; strength: number }

/**
 * The assistant's "living" orb: a soft violet sphere with an inner aurora,
 * a ring of radial bars fed by the mic level history, ripples on voice peaks
 * and a rotating comet ring while thinking.
 *
 * Performance (Raspberry Pi kiosk): a single <canvas>, one rAF loop, no
 * Preact state per frame (mode/level are read from refs), DPR capped at 1.5
 * (1 in low-perf), frame rate throttled per state (calm states draw at
 * 15–30fps), a lighter scene in low-perf mode, a near-static one with
 * prefers-reduced-motion, and the loop sleeps while the page is hidden.
 */
function VoiceOrbImpl({
  levelRef,
  mode,
  lowPerf = false,
  variant = 'hero',
  className = '',
}: {
  levelRef: RefObject<number>
  mode: OrbMode
  lowPerf?: boolean
  variant?: 'hero' | 'mini'
  className?: string
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const modeRef = useRef<OrbMode>(mode)
  useEffect(() => {
    modeRef.current = mode
  }, [mode])

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d', { alpha: true })
    if (!canvas || !ctx) return

    const reduced =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const dpr = Math.min(window.devicePixelRatio || 1, lowPerf ? 1 : 1.5)
    const mini = variant === 'mini'
    const points = lowPerf || mini ? 48 : 84
    const barCount = lowPerf ? 40 : mini ? 36 : 72
    const maxRipples = lowPerf ? 2 : 5
    const hasConic = typeof ctx.createConicGradient === 'function'

    let w = 0
    let h = 0
    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      w = rect.width
      h = rect.height
      canvas.width = Math.max(1, Math.round(w * dpr))
      canvas.height = Math.max(1, Math.round(h * dpr))
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null
    ro?.observe(canvas)

    const pal = clonePalette(PALETTES[modeRef.current])
    let activity = ACTIVITY[modeRef.current]
    let level = 0
    let slowLevel = 0
    let pop = 0
    let think = 0
    let t = Math.random() * 10
    let lastMode: OrbMode = modeRef.current
    let lastRipple = 0
    let lastEnv = 0
    const hist = new Float32Array(HIST)
    let head = 0
    const ripples: Ripple[] = []
    const xs = new Float32Array(points)
    const ys = new Float32Array(points)

    let raf = 0
    let running = true
    let last = performance.now()
    let clock = 0

    const stats = import.meta.env.DEV ? ((window as any).__orbStats = { frames: 0, drawMs: 0 }) : null

    function frameInterval(m: OrbMode) {
      if (reduced) return 100
      if (m === 'muted') return lowPerf ? 100 : 66
      if (m === 'wake' || m === 'idle') return lowPerf ? 50 : 33
      return lowPerf ? 33 : 0
    }

    function spawn(strength: number, delay = 0) {
      if (reduced) return
      if (ripples.length >= maxRipples) ripples.shift()
      ripples.push({ born: clock + delay, strength })
    }

    function step(dt: number) {
      const m = modeRef.current
      if (m !== lastMode) {
        if (m === 'heard') {
          pop = 1
          spawn(1)
          spawn(0.8, 0.18)
          spawn(0.6, 0.36)
        }
        lastMode = m
      }
      t += dt * (reduced ? 0.15 : 1)
      clock += dt
      lerpPalette(pal, PALETTES[m], 1 - Math.exp(-dt * 5))
      activity += (ACTIVITY[m] - activity) * (1 - Math.exp(-dt * 4))
      pop *= Math.exp(-dt * 3.2)
      think += ((m === 'thinking' ? 1 : 0) - think) * (1 - Math.exp(-dt * 6))

      let target: number
      if (m === 'speaking') target = speechEnvelope(t)
      else if (m === 'thinking') target = 0.22 + 0.08 * Math.sin(t * 3.1)
      else target = Math.min(1, Math.pow(Math.max(0, (levelRef.current ?? 0) * 6), 0.85)) * MIC_GAIN[m]
      const rate = target > level ? 16 : 5
      level += (target - level) * (1 - Math.exp(-dt * rate))
      slowLevel += (level - slowLevel) * (1 - Math.exp(-dt * 1.5))

      head = (head + 1) % HIST
      hist[head] = level

      if (m === 'listening' || m === 'heard') {
        if (level > 0.3 && level - slowLevel > 0.1 && clock - lastRipple > 0.35) {
          spawn(Math.min(1, level))
          lastRipple = clock
        }
      } else if (m === 'speaking') {
        if (target > 0.82 && lastEnv <= 0.82 && clock - lastRipple > 0.45) {
          spawn(0.7)
          lastRipple = clock
        }
      } else if (m === 'wake' || m === 'idle') {
        if (clock - lastRipple > 3.6) {
          spawn(0.45)
          lastRipple = clock
        }
      }
      lastEnv = target
      while (ripples.length && clock - ripples[0].born > 1.9) ripples.shift()
    }

    function render() {
      ctx!.clearRect(0, 0, w, h)
      const s = Math.min(w, h)
      if (s < 8) return
      const cx = w / 2
      const cy = h / 2
      const m = modeRef.current
      const R = s * (mini ? 0.3 : 0.27)
      const e = level * Math.max(activity, MIC_GAIN[m] > 0 ? 0.5 : activity)
      const breathe = reduced ? 0 : 0.02 * Math.sin(t * 1.25) * (1 - activity * 0.5)
      const Rb = R * (1 + breathe + 0.07 * e + 0.08 * pop)

      // 1. Halo
      const haloR = R * ((mini ? 1.55 : 1.7) + 0.2 * e + 0.12 * pop)
      const halo = ctx!.createRadialGradient(cx, cy, R * 0.55, cx, cy, haloR)
      halo.addColorStop(0, rgba(pal.glow, 0.3 + 0.3 * e + 0.15 * activity))
      halo.addColorStop(0.55, rgba(pal.glow, 0.08 + 0.1 * e))
      halo.addColorStop(1, rgba(pal.glow, 0))
      ctx!.fillStyle = halo
      ctx!.fillRect(cx - haloR, cy - haloR, haloR * 2, haloR * 2)
      if (!lowPerf && !mini) {
        // warm (peach) counter-glow, offset to the lower right
        const ox = cx + R * 0.55
        const oy = cy + R * 0.5
        const wr = R * 1.25
        const warm = ctx!.createRadialGradient(ox, oy, 0, ox, oy, wr)
        warm.addColorStop(0, rgba(pal.auraB, 0.22 + 0.2 * e))
        warm.addColorStop(1, rgba(pal.auraB, 0))
        ctx!.fillStyle = warm
        ctx!.fillRect(ox - wr, oy - wr, wr * 2, wr * 2)
      }

      // 2. Ripples
      const maxRip = mini ? 0.6 : 0.78
      for (const r of ripples) {
        const p = (clock - r.born) / 1.9
        if (p < 0 || p > 1) continue
        const ease = 1 - Math.pow(1 - p, 3)
        ctx!.beginPath()
        ctx!.arc(cx, cy, R * (1.08 + maxRip * ease), 0, Math.PI * 2)
        ctx!.strokeStyle = rgba(pal.glow, (1 - p) * (1 - p) * 0.5 * r.strength)
        ctx!.lineWidth = Math.max(1, R * 0.025 * (1 - p) + 0.75)
        ctx!.stroke()
      }

      // 3. Thinking: two counter-rotating comet arcs
      if (think > 0.02) {
        const segs = lowPerf ? 8 : 14
        ctx!.lineCap = 'round'
        for (let ring = 0; ring < 2; ring += 1) {
          const dir = ring ? -1 : 1
          const rr = R * (ring ? 1.3 : 1.2)
          const head0 = t * (ring ? 1.7 : 2.4) * dir + ring * Math.PI
          const len = ring ? 1.1 : 1.6
          ctx!.lineWidth = Math.max(1.5, R * (ring ? 0.022 : 0.032))
          for (let i = 0; i < segs; i += 1) {
            const k0 = i / segs
            const k1 = (i + 1) / segs
            ctx!.beginPath()
            ctx!.arc(cx, cy, rr, head0 - dir * len * (1 - k0), head0 - dir * len * (1 - k1), dir < 0)
            ctx!.strokeStyle = rgba(ring ? pal.auraB : pal.glow, Math.pow(k1, 1.6) * (ring ? 0.6 : 0.9) * think)
            ctx!.stroke()
          }
        }
      }

      // 4. Radial bar ring (mic/voice history flowing from the top down both sides)
      const barAlpha = Math.min(1, activity * 1.3) * (1 - 0.65 * think)
      if (barAlpha > 0.03) {
        const inner = R * (mini ? 1.2 : 1.17)
        const maxLen = R * (mini ? 0.35 : 0.38)
        const bw = Math.max(1.5, R * (mini ? 0.045 : 0.03))
        ctx!.beginPath()
        for (let i = 0; i < barCount; i += 1) {
          const th = (i / barCount) * Math.PI * 2 - Math.PI / 2
          const d = Math.abs(((i / barCount) * 2 + 1) % 2 - 1) // 0 at top → 1 at bottom
          const idx = (head - Math.floor((1 - d) * (HIST - 1)) + HIST * 2) % HIST
          const v = hist[idx]
          const mod = reduced ? 0.8 : 0.62 + 0.38 * Math.sin(i * 1.73 + t * 5.2) * Math.sin(i * 0.61 - t * 2.3)
          const len = bw * 0.6 + maxLen * v * mod * (0.55 + 0.45 * activity) + (m === 'wake' || m === 'idle' ? R * 0.025 * (1 + Math.sin(t * 1.4 + i * 0.35)) : 0)
          const c = Math.cos(th)
          const sn = Math.sin(th)
          ctx!.moveTo(cx + c * inner, cy + sn * inner)
          ctx!.lineTo(cx + c * (inner + len), cy + sn * (inner + len))
        }
        if (hasConic && !lowPerf) {
          const g = ctx!.createConicGradient(-Math.PI / 2 + t * 0.15, cx, cy)
          const a1 = mix(pal.auraA, pal.deep, 0.35)
          const a2 = mix(pal.auraB, pal.deep, 0.2)
          g.addColorStop(0, rgba(pal.glow, barAlpha))
          g.addColorStop(0.33, rgba(a1, barAlpha))
          g.addColorStop(0.66, rgba(a2, barAlpha))
          g.addColorStop(1, rgba(pal.glow, barAlpha))
          ctx!.strokeStyle = g
        } else {
          ctx!.strokeStyle = rgba(pal.glow, barAlpha * 0.85)
        }
        ctx!.lineWidth = bw
        ctx!.lineCap = 'round'
        ctx!.stroke()
      }

      // 5. Orb body: a softly deforming blob
      const motion = reduced ? 0 : 1
      const amp = Math.min(0.055, 0.014 + 0.014 * activity + 0.05 * e + 0.03 * think) * motion
      for (let i = 0; i < points; i += 1) {
        const th = (i / points) * Math.PI * 2
        const n =
          0.5 * Math.sin(2 * th + 0.9 * t + 0.4) +
          0.35 * Math.sin(3 * th - 1.3 * t + 1.7) +
          0.15 * Math.sin(4 * th + 1.7 * t + 2.9) +
          e * 0.3 * Math.sin(5 * th - 2.6 * t)
        const r = Rb * (1 + amp * n)
        xs[i] = cx + Math.cos(th) * r
        ys[i] = cy + Math.sin(th) * r
      }
      ctx!.beginPath()
      ctx!.moveTo((xs[points - 1] + xs[0]) / 2, (ys[points - 1] + ys[0]) / 2)
      for (let i = 0; i < points; i += 1) {
        const j = (i + 1) % points
        ctx!.quadraticCurveTo(xs[i], ys[i], (xs[i] + xs[j]) / 2, (ys[i] + ys[j]) / 2)
      }
      ctx!.closePath()

      const body = ctx!.createRadialGradient(cx - Rb * 0.32, cy - Rb * 0.38, Rb * 0.05, cx, cy, Rb * 1.12)
      body.addColorStop(0, rgba(pal.hi, 1))
      body.addColorStop(0.38, rgba(pal.mid, 1))
      body.addColorStop(1, rgba(pal.deep, 1))
      ctx!.fillStyle = body
      ctx!.fill()

      ctx!.save()
      ctx!.clip()
      const box = Rb * 1.2
      const spin = SPIN[m] * motion
      // inner aurora (sky + peach light swirling inside the sphere)
      const auras: Array<[RGB, number, number, number]> = lowPerf
        ? [[pal.auraA, 0.7, 0.9, 0]]
        : [[pal.auraA, 0.7, 0.9, 0], [pal.auraB, -0.6, -0.8, 2.1]]
      for (const [col, fx, fy, ph] of auras) {
        const ax = cx + Rb * 0.48 * Math.cos(t * fx * spin + ph)
        const ay = cy + Rb * 0.42 * Math.sin(t * fy * spin + ph * 0.7)
        const ar = Rb * (0.78 + 0.18 * e)
        const g = ctx!.createRadialGradient(ax, ay, 0, ax, ay, ar)
        g.addColorStop(0, rgba(col, 0.62 + 0.25 * e))
        g.addColorStop(1, rgba(col, 0))
        ctx!.fillStyle = g
        ctx!.fillRect(ax - ar, ay - ar, ar * 2, ar * 2)
      }
      if (!lowPerf) {
        // edge shading keeps the sphere's volume once the aurora is on top
        const vig = ctx!.createRadialGradient(cx, cy, Rb * 0.62, cx, cy, Rb * 1.08)
        vig.addColorStop(0, rgba(pal.deep, 0))
        vig.addColorStop(1, rgba(pal.deep, 0.55))
        ctx!.fillStyle = vig
        ctx!.fillRect(cx - box, cy - box, box * 2, box * 2)
      }
      // specular highlight
      const hx = cx - Rb * 0.34
      const hy = cy - Rb * 0.42
      const hr = Rb * 0.62
      const spec = ctx!.createRadialGradient(hx, hy, 0, hx, hy, hr)
      spec.addColorStop(0, 'rgba(255,255,255,0.75)')
      spec.addColorStop(0.45, 'rgba(255,255,255,0.18)')
      spec.addColorStop(1, 'rgba(255,255,255,0)')
      ctx!.fillStyle = spec
      ctx!.fillRect(hx - hr, hy - hr, hr * 2, hr * 2)
      ctx!.restore()

      ctx!.lineWidth = 1
      ctx!.strokeStyle = 'rgba(255,255,255,0.45)'
      ctx!.stroke()
    }

    function frame(now: number) {
      if (!running) return
      raf = requestAnimationFrame(frame)
      const elapsed = now - last
      if (elapsed < frameInterval(modeRef.current) - 2) return
      last = now
      step(Math.min(0.1, elapsed / 1000))
      if (stats) {
        const t0 = performance.now()
        render()
        stats.frames += 1
        stats.drawMs += performance.now() - t0
      } else {
        render()
      }
    }

    function onVisibility() {
      cancelAnimationFrame(raf)
      if (!document.hidden) {
        last = performance.now()
        raf = requestAnimationFrame(frame)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    if (!document.hidden) raf = requestAnimationFrame(frame)
    return () => {
      running = false
      cancelAnimationFrame(raf)
      ro?.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [levelRef, lowPerf, variant])

  return <canvas ref={canvasRef} className={`voice-orb ${variant} ${className}`} aria-hidden="true" />
}

export const VoiceOrb = memo(VoiceOrbImpl)
