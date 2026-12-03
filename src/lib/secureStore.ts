import { Capacitor } from '@capacitor/core'
import { SecureStorage } from '@aparajita/capacitor-secure-storage'

/**
 * Secrets (tokens, device id): Keychain on iOS, Keystore on Android.
 * In the browser during development it falls back to localStorage.
 */
const native = () => Capacitor.isNativePlatform()
const PREFIX = 'kpturi.'

export const secureStore = {
  async get(key: string): Promise<string | null> {
    if (!native()) return localStorage.getItem(PREFIX + key)
    const value = await SecureStorage.get(PREFIX + key, false, false).catch(() => null)
    return typeof value === 'string' ? value : null
  },
  async set(key: string, value: string): Promise<void> {
    if (!native()) return localStorage.setItem(PREFIX + key, value)
    await SecureStorage.set(PREFIX + key, value, false, false)
  },
  async remove(key: string): Promise<void> {
    if (!native()) return localStorage.removeItem(PREFIX + key)
    await SecureStorage.remove(PREFIX + key, false).catch(() => undefined)
  },
}
