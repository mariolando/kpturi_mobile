import { registerPlugin } from '@capacitor/core'
import type { KpturiRecorderPlugin } from './definitions'

/** Native recorder (Android foreground service / iOS AVAudioEngine). */
export const KpturiRecorder = registerPlugin<KpturiRecorderPlugin>('KpturiRecorder', {
  web: () => import('./web').then((m) => new m.KpturiRecorderWeb()),
})

export * from './definitions'
