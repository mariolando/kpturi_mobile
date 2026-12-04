/**
 * Presence for the portal: standby while the app is open with the mics idle,
 * online while a meeting is being recorded, offline when the app goes away
 * (said right away when it can; otherwise 2 minutes without a heartbeat).
 * Heartbeat every 30 s, every 10 s during a meeting. Phone + each of its mics.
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

  function ids(channels: number): string[] {
    return [phoneId, ...Array.from({ length: Math.max(1, channels) }, (_, i) => `${phoneId}:ch${i}`)]
  }

  async function beat(forced?: 'offline'): Promise<void> {
    const s = deps.state()
    const base = {
      presence: forced ?? (s.recording ? 'online' : 'standby'),
      session_id: s.sessionId,
      session_status: s.recording ? 'active' : 'draft',
      speaker_name: s.speaker,
      mic_enabled: true,
      recording: s.recording,
    }
    for (const id of ids(s.channels)) {
      // The phone itself (the group) is online whenever the app is open; its
      // mics wait in standby until a meeting records them.
      const body = id === phoneId ? { ...base, speaker_name: '', presence: forced ?? 'online' } : base
      await deps.push(id, body).catch(() => undefined)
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
    /** App closed / in the background without a meeting, or logging out. */
    async goOffline(): Promise<void> {
      running = false
      if (timer !== null) cancel(timer)
      timer = null
      if (phoneId) await beat('offline')
    },
  }
}
