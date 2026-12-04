/**
 * "I'm alive" for the portal: the phone (and each of its mics) shows Online
 * while the app is open — a device counts as online for 2 minutes after its
 * last status. Every 30 s, every 10 s during a meeting (recording = true).
 */
type State = { recording: boolean; sessionId: string; channels: number; speaker: string }

type Deps = {
  register: () => Promise<string>
  push: (deviceId: string, body: Record<string, unknown>) => Promise<void>
  state: () => State
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (h: unknown) => void
}

export const IDLE_MS = 30_000
export const MEETING_MS = 10_000

export function createPresence(deps: Deps) {
  const later = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms))
  const cancel = deps.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>))
  let phoneId = ''
  let timer: unknown = null
  let running = false

  async function beat(): Promise<void> {
    const s = deps.state()
    const base = {
      session_id: s.sessionId,
      session_status: s.recording ? 'active' : 'draft',
      speaker_name: s.speaker,
      mic_enabled: true,
      recording: s.recording,
    }
    const ids = [phoneId, ...Array.from({ length: Math.max(1, s.channels) }, (_, i) => `${phoneId}:ch${i}`)]
    for (const id of ids) {
      await deps.push(id, id === phoneId ? { ...base, speaker_name: '' } : base).catch(() => undefined)
    }
  }

  function schedule(): void {
    if (!running) return
    timer = later(() => { void tick() }, deps.state().recording ? MEETING_MS : IDLE_MS)
  }

  async function tick(): Promise<void> {
    timer = null
    await beat()
    schedule()
  }

  return {
    _deps: deps,
    async start(): Promise<void> {
      if (running) return
      running = true
      try {
        phoneId = await deps.register()
      } catch {
        running = false
        return
      }
      await tick()
    },
    /** Report right away (meeting started/ended). */
    now(): void {
      if (!running || !phoneId) return
      if (timer !== null) cancel(timer)
      void tick()
    },
    stop(): void {
      running = false
      if (timer !== null) cancel(timer)
      timer = null
    },
  }
}
