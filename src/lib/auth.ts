import { BASE_URL } from './config'
import { secureStore } from './secureStore'

/** The logged-in user (one user ↔ one organization; admins pick any). */
export type Me = { id: string; name: string; role: string; organization_id: string | null }

const K_ACCESS = 'access_token'
const K_REFRESH = 'refresh_token'
const K_ME = 'me'
const K_DEVICE = 'device_id'
const K_DB = 'db'
const ADMIN_ORG_KEY = 'kpturi.admin_org'
const LAST_DB_KEY = 'kpturi.last_db'

/** An active bank (database) users can log in to. */
export type Banco = { slug: string; name: string }
export const DEFAULT_DB: Banco = { slug: 'producao', name: 'Produção' }

export const NO_ORG_MESSAGE = 'Usuário sem organização. Fale com o administrador.'

let access: string | null = null
let current: Me | null = null
let currentBanco: Banco = DEFAULT_DB
/** ok = new token; expired = must log in again; unavailable = network/server down, try later. */
export type RefreshResult = 'ok' | 'expired' | 'unavailable'
let refreshing: Promise<RefreshResult> | null = null

/**
 * Calls made without an access token (login, refresh, logout, password reset)
 * tell the server their bank in X-KPTURI-DB: the bank being logged into, else
 * the bank of the saved session.
 */
async function post(path: string, body: unknown): Promise<Response> {
  const bank = (body as { db?: string } | null)?.db || currentBanco.slug
  return fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-KPTURI-DB': bank },
    body: JSON.stringify(body),
  })
}

async function detail(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null)
  return typeof body?.detail === 'string' ? body.detail : fallback
}

/** A UUID created once per installation and kept in secure storage. */
export async function getDeviceId(): Promise<string> {
  const saved = await secureStore.get(K_DEVICE)
  if (saved) return saved
  const id = crypto.randomUUID()
  await secureStore.set(K_DEVICE, id)
  return id
}

/**
 * The phone as a mic of the organization: one id per installation + user +
 * organization. Another login on the same phone (or the admin switching
 * organizations) is another device, registered in the right organization —
 * the server never moves a device between organizations.
 * (getDeviceId stays per installation: it is what the login tokens use.)
 */
export async function getPhoneDeviceId(): Promise<string> {
  const install = await getDeviceId()
  const user = current?.id ?? 'anon'
  const org = currentOrg() ?? 'none'
  return `${install}-${user.slice(0, 8)}-${org.slice(0, 8)}`
}

async function clear(): Promise<void> {
  access = null
  current = null
  currentBanco = DEFAULT_DB
  await Promise.all([secureStore.remove(K_ACCESS), secureStore.remove(K_REFRESH), secureStore.remove(K_ME), secureStore.remove(K_DB)])
}

/** Active banks; empty on any failure (the login then uses the default bank). */
export async function listDatabases(): Promise<Banco[]> {
  try {
    const res = await fetch(`${BASE_URL}/databases`)
    if (!res.ok) return []
    const body = await res.json()
    return Array.isArray(body)
      ? body.filter((b) => b && typeof b.slug === 'string').map((b) => ({ slug: b.slug, name: String(b.name ?? b.slug) }))
      : []
  } catch {
    return []
  }
}

/** The bank picked at the last login (remembered across logouts). */
export function lastDb(): string | null {
  try { return localStorage.getItem(LAST_DB_KEY) } catch { return null }
}

/** The select only shows up when there is a real choice. */
export function showBancoSelect(bancos: Banco[]): boolean {
  return bancos.length > 1
}

/** Remembered choice if still active, else the first bank. */
export function initialDb(bancos: Banco[]): Banco | null {
  const last = lastDb()
  return bancos.find((b) => b.slug === last) ?? bancos[0] ?? null
}

export async function login(username: string, password: string, db?: Banco): Promise<Me> {
  const device_id = await getDeviceId()
  const res = await post('/auth/login', { username, password, client: 'mobile', device_id, ...(db ? { db: db.slug } : {}) })
  if (!res.ok) throw new Error(await detail(res, 'Não foi possível entrar. Tente de novo.'))
  const body = await res.json()
  const me: Me = { id: body.user_id, name: body.name, role: body.role, organization_id: body.organization_id ?? null }
  if (me.role !== 'admin' && !me.organization_id) throw new Error(NO_ORG_MESSAGE)
  access = body.access_token
  current = me
  await secureStore.set(K_ACCESS, body.access_token)
  if (body.refresh_token) await secureStore.set(K_REFRESH, body.refresh_token)
  await secureStore.set(K_ME, JSON.stringify(me))
  currentBanco = db ?? DEFAULT_DB
  await secureStore.set(K_DB, JSON.stringify(currentBanco))
  if (db) { try { localStorage.setItem(LAST_DB_KEY, db.slug) } catch { /* storage off */ } }
  window.dispatchEvent(new Event('auth:login'))
  return me
}

/** Restores the saved session at app start (null = show the login screen). */
export async function restore(): Promise<Me | null> {
  const [token, saved, savedDb] = await Promise.all([secureStore.get(K_ACCESS), secureStore.get(K_ME), secureStore.get(K_DB)])
  if (!token || !saved) return null
  try { currentBanco = savedDb ? (JSON.parse(savedDb) as Banco) : DEFAULT_DB } catch { currentBanco = DEFAULT_DB }
  access = token
  current = JSON.parse(saved) as Me
  return current
}

export async function logout(): Promise<void> {
  const refresh_token = await secureStore.get(K_REFRESH)
  if (refresh_token) await post('/auth/logout', { refresh_token }).catch(() => undefined)
  await clear()
}

export async function getAccessToken(): Promise<string | null> {
  if (access) return access
  access = await secureStore.get(K_ACCESS)
  return access
}

/**
 * Rotates the refresh token, one request at a time. Only a 401 from the
 * server ends the login; a network error or 5xx keeps it (the caller retries
 * later), so a flaky connection never throws the user out mid-meeting.
 */
export function refreshSession(): Promise<RefreshResult> {
  refreshing ??= (async (): Promise<RefreshResult> => {
    try {
      const refresh_token = await secureStore.get(K_REFRESH)
      if (!refresh_token) return 'expired'
      let res: Response
      try {
        res = await post('/auth/refresh', { refresh_token, device_id: await getDeviceId() })
      } catch {
        return 'unavailable'
      }
      if (res.status === 401) {
        await clear()
        return 'expired'
      }
      if (!res.ok) return 'unavailable'
      const body = await res.json()
      access = body.access_token
      await secureStore.set(K_ACCESS, body.access_token)
      await secureStore.set(K_REFRESH, body.refresh_token)
      return 'ok'
    } catch {
      return 'unavailable'
    } finally {
      refreshing = null
    }
  })()
  return refreshing
}

/** true = new access token. */
export async function refresh(): Promise<boolean> {
  return (await refreshSession()) === 'ok'
}

/** Bank the logged-in session works in. */
export function currentDb(): Banco {
  return currentBanco
}

export function me(): Me | null {
  return current
}

/** Organization the app works in: the user's own, or the admin's choice. */
export function currentOrg(): string | null {
  if (!current) return null
  if (current.role !== 'admin') return current.organization_id
  return localStorage.getItem(ADMIN_ORG_KEY) || current.organization_id
}

export function setAdminOrg(id: string): void {
  localStorage.setItem(ADMIN_ORG_KEY, id)
}

export async function forgotPassword(email: string): Promise<void> {
  const res = await post('/auth/forgot-password', { email })
  if (!res.ok) throw new Error(await detail(res, 'Não foi possível enviar o link. Tente de novo.'))
}
