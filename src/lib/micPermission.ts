import { KpturiRecorder } from '../plugins/kpturiRecorder'

export const MIC_BLOCKED_MESSAGE =
  'O microfone está bloqueado para o KPTURI. Libere em Configurações do aparelho → Apps → KPTURI Assistente → Permissões → Microfone, e abra o app de novo.'

/**
 * Asks for the microphone right after login (system dialog), instead of
 * waiting for the WebView or the recorder to need it. true = allowed.
 */
export async function ensureMicPermission(): Promise<boolean> {
  try {
    const now = await KpturiRecorder.checkPermissions()
    const missing = (['microphone', 'notifications', 'bluetooth'] as const).filter((p) => now[p] !== undefined && now[p] !== 'granted')
    if (!missing.length) return true
    // One system round: microphone (required), notifications (recording notice
    // with the screen off), Bluetooth (headset mics). Only the mic is required.
    const asked = await KpturiRecorder.requestPermissions({ permissions: [...missing] })
    return asked.microphone === 'granted'
  } catch (error) {
    console.warn('[mic] permissão', error)
    return false
  }
}
