import { Capacitor } from '@capacitor/core'
import { KpturiRecorder } from '../plugins/kpturiRecorder'

/**
 * Background mode (Android, while logged in): a foreground service with the
 * notification "KPTURI ativo" keeps the app alive with the screen off, so the
 * wake word, uploads and the portal status keep working. iOS only allows
 * background audio during a recording, so there it stays off.
 */
let active = false

export function backgroundActive(): boolean {
  return active
}

export async function enableBackground(on: boolean): Promise<boolean> {
  if (Capacitor.getPlatform() !== 'android') return (active = false)
  try {
    active = (await KpturiRecorder.keepAlive({ enabled: on })).active
  } catch (error) {
    console.warn('[background]', error)
    active = false
  }
  return active
}

export async function batteryUnrestricted(): Promise<boolean> {
  try {
    return (await KpturiRecorder.batteryStatus()).unrestricted
  } catch {
    return true
  }
}

const ASKED_KEY = 'kpturi.batteryAsked'

/** Ask once per install (Android, background mode on, still restricted). */
export async function shouldAskBattery(): Promise<boolean> {
  if (!active) return false
  try {
    if (localStorage.getItem(ASKED_KEY)) return false
  } catch {
    return false
  }
  return !(await batteryUnrestricted())
}

export function markBatteryAsked(): void {
  try { localStorage.setItem(ASKED_KEY, '1') } catch { /* private mode */ }
}

/** Screen off / app minimized AND not kept alive (then audio work may pause). */
export function pageHidden(): boolean {
  return document.hidden && !active
}
