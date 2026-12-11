import { registerPlugin } from '@capacitor/core'
import type { KpturiCallPlugin } from './definitions'

/** Native only (Android apk flavor); check callRecordingAvailable() first. */
export const KpturiCall = registerPlugin<KpturiCallPlugin>('KpturiCall')

export * from './definitions'
