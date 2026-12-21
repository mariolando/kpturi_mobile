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

/** Every mic stream the WebView opened (all of them must end to free the mic). */
const open = new Set<MediaStream>()

/**
 * Wraps getUserMedia once at startup: tracks every audio stream, and while
 * suspended refuses new ones — so no consumer (level meter, command recorder,
 * wake word) can keep or re-take the phone's mic during an external capture.
 */
export function installGetUserMediaGuard(md: MediaDevices | undefined = globalThis.navigator?.mediaDevices): void {
  if (!md || (md as { __kpturiGuard?: boolean }).__kpturiGuard) return
  const original = md.getUserMedia.bind(md)
  md.getUserMedia = async (constraints?: MediaStreamConstraints) => {
    if (constraints?.audio && webMicSuspended()) {
      throw new DOMException('Microfone do celular liberado para o microfone externo', 'NotReadableError')
    }
    const stream = await original(constraints)
    if (constraints?.audio) open.add(stream)
    return stream
  }
  ;(md as { __kpturiGuard?: boolean }).__kpturiGuard = true
}

function stopAll(): void {
  open.forEach((s) => s.getTracks().forEach((t) => t.stop()))
  open.clear()
}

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
    stopAll()
    await wait(RELEASE_MS)
  }
}

export function resumeWebMic(reason: string): void {
  if (!reasons.delete(reason)) return
  if (!webMicSuspended()) notify()
}
