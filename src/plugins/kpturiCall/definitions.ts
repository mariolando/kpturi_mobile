import type { PluginListenerHandle } from '@capacitor/core'

export type PhonePermission = 'granted' | 'denied' | 'prompt'
export type PickedContact = { name: string; number: string } | { cancelled: true }
/** answered: false only when known unanswered; otherwise the server decides from the recording. */
export type CallStateEvent = { state: 'active' | 'ended' | 'timeout'; answered?: boolean }

/** "Ligar e gravar" — exists only in the Android apk flavor (see android/app/src/apk). */
export interface KpturiCallPlugin {
  /** inCall: the phone is already on a call (a recording would capture it). */
  status(): Promise<{ accessibility: boolean; phone: PhonePermission; inCall: boolean }>
  requestPhonePermission(): Promise<{ phone: PhonePermission }>
  openAccessibilitySettings(): Promise<void>
  pickContact(): Promise<PickedContact>
  /** Dials with the normal dialer and reports 'callState' events. */
  dial(options: { number: string; speaker: boolean }): Promise<void>
  /** Opens the dialer with the number, nothing recorded. */
  dialOnly(options: { number: string }): Promise<void>
  addListener(event: 'callState', cb: (e: CallStateEvent) => void): Promise<PluginListenerHandle>
}
