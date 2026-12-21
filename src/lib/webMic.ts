/**
 * The WebView keeps the phone's own mic open for the voice assistant (wake
 * word / commands). On Samsung (and other) phones, while that capture is
 * active Android routes every other capture of the app to the SAME mic and
 * silently ignores a request for an external one (USB lavalier receiver).
 * Native captures on an external mic suspend it here first; it reopens when
 * the last of them ends.
 */
const reasons = new Set<string>()
const listeners = new Set<(suspended: boolean) => void>()

/** Time for Android to release the WebView capture before another opens. */
export const RELEASE_MS = 400

export function webMicSuspended(): boolean {
  return reasons.size > 0
}

export function onWebMicChange(cb: (suspended: boolean) => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

function notify(): void {
  const s = webMicSuspended()
  listeners.forEach((cb) => cb(s))
}

/** Suspends the WebView mic (for `reason`) and waits until Android released it. */
export async function suspendWebMic(reason: string, wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<void> {
  const was = webMicSuspended()
  reasons.add(reason)
  if (!was) {
    notify()
    await wait(RELEASE_MS)
  }
}

export function resumeWebMic(reason: string): void {
  if (!reasons.delete(reason)) return
  if (!webMicSuspended()) notify()
}
