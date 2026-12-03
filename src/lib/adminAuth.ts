/**
 * KBOX admin access.
 *
 * Online: 2FA — the admin identifies (by voice "acesso do administrador,
 * Sandro" or by typing the mobile number) and types the 6-digit code e-mailed
 * by the server; the server returns a token valid for 15 minutes.
 * Offline (server unreachable): the offline admin password, checked locally
 * against a PBKDF2-SHA256 hash cached from the last /assistant/context — the
 * password itself is never stored on the KBOX.
 */

import type { OfflineAdminSecret } from './api'

const SECRET_KEY = 'kpturi.offlineAdmin'
const SESSION_KEY = 'kpturi.adminSession'

export type AdminSession = { name: string; token: string | null; offline: boolean; expiresAt: number }

export function cacheOfflineSecret(secret: OfflineAdminSecret | null | undefined): void {
  try {
    if (secret) localStorage.setItem(SECRET_KEY, JSON.stringify(secret))
  } catch {
    /* storage unavailable */
  }
}

export function cachedOfflineSecret(): OfflineAdminSecret | null {
  try {
    const raw = localStorage.getItem(SECRET_KEY)
    return raw ? (JSON.parse(raw) as OfflineAdminSecret) : null
  } catch {
    return null
  }
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2))
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

function bytesToHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Constant-time-ish compare of two hex strings. */
function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export async function verifyOfflinePassword(password: string, secret: OfflineAdminSecret): Promise<boolean> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: hexToBytes(secret.salt), iterations: secret.iterations },
    key,
    256,
  )
  return sameHex(bytesToHex(bits), secret.hash)
}

export function saveAdminSession(s: AdminSession): void {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(s))
  } catch {
    /* ignore */
  }
}

export function loadAdminSession(): AdminSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY)
    const s = raw ? (JSON.parse(raw) as AdminSession) : null
    return s && s.expiresAt > Date.now() ? s : null
  } catch {
    return null
  }
}

export function clearAdminSession(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY)
  } catch {
    /* ignore */
  }
}

/** "Acesso do administrador, Sandro" → "Sandro"; null when it isn't that request. */
export function parseAdminRequest(text: string): string | null {
  const folded = text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  const m = folded.match(/acesso\s+(?:do|de|da)?\s*(?:o\s+)?administrador[a]?[\s,.:-]*(.*)$/)
  if (!m) return null
  return text.slice(text.length - m[1].length).replace(/^[\s,.:-]+|[.!?]+$/g, '').trim()
}
