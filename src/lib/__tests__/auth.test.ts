import { beforeEach, describe, expect, it, vi } from 'vitest'

type Call = { url: string; body: any; headers: Record<string, string> }
let calls: Call[]

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

async function freshModules() {
  vi.resetModules()
  const auth = await import('../auth')
  const api = await import('../api')
  return { auth, api }
}

function mockFetch(handler: (url: string, body: any, headers: Record<string, string>) => Response | Promise<Response>) {
  calls = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body
    const headers = (init?.headers ?? {}) as Record<string, string>
    calls.push({ url, body, headers })
    return handler(url, body, headers)
  }))
}

const LOGIN_OK = {
  access_token: 'acc-1', refresh_token: 'ref-1', user_id: 'u1', username: 'ana', name: 'Ana', role: 'user',
  organization_id: 'org-1',
}

beforeEach(() => {
  localStorage.clear()
})

describe('auth', () => {
  it('login sends client mobile and device_id', async () => {
    mockFetch(() => json(200, LOGIN_OK))
    const { auth } = await freshModules()
    const me = await auth.login('ana', 'segredo')
    expect(me).toEqual({ id: 'u1', name: 'Ana', role: 'user', organization_id: 'org-1' })
    const deviceId = await auth.getDeviceId()
    expect(calls[0].url).toMatch(/\/auth\/login$/)
    expect(calls[0].body).toEqual({ username: 'ana', password: 'segredo', client: 'mobile', device_id: deviceId })
    expect(await auth.getAccessToken()).toBe('acc-1')
    expect(await auth.getDeviceId()).toBe(deviceId)
  })

  it('user without org shows error', async () => {
    mockFetch(() => json(200, { ...LOGIN_OK, organization_id: null }))
    const { auth } = await freshModules()
    await expect(auth.login('ana', 'x')).rejects.toThrow('Usuário sem organização. Fale com o administrador.')
    expect(await auth.getAccessToken()).toBeNull()
  })

  it('admin without org may log in and picks one', async () => {
    mockFetch(() => json(200, { ...LOGIN_OK, role: 'admin', organization_id: null }))
    const { auth } = await freshModules()
    await auth.login('root', 'x')
    expect(auth.currentOrg()).toBeNull()
    auth.setAdminOrg('org-9')
    expect(auth.currentOrg()).toBe('org-9')
  })

  it('refresh is single-flight', async () => {
    let resolveRefresh!: (r: Response) => void
    mockFetch((url) => {
      if (url.endsWith('/auth/login')) return json(200, LOGIN_OK)
      return new Promise<Response>((r) => { resolveRefresh = r })
    })
    const { auth } = await freshModules()
    await auth.login('ana', 'x')
    const a = auth.refresh()
    const b = auth.refresh()
    await vi.waitFor(() => expect(resolveRefresh).toBeTypeOf('function'))
    resolveRefresh(json(200, { access_token: 'acc-2', refresh_token: 'ref-2' }))
    expect(await a).toBe(true)
    expect(await b).toBe(true)
    expect(calls.filter((c) => c.url.endsWith('/auth/refresh'))).toHaveLength(1)
    expect(await auth.getAccessToken()).toBe('acc-2')
  })

  it('401 then refresh then retry succeeds', async () => {
    mockFetch((url, _b, headers) => {
      if (url.endsWith('/auth/login')) return json(200, LOGIN_OK)
      if (url.endsWith('/auth/refresh')) return json(200, { access_token: 'acc-2', refresh_token: 'ref-2' })
      return headers.Authorization === 'Bearer acc-2' ? json(200, { ok: true }) : json(401, { detail: 'expired' })
    })
    const { auth, api } = await freshModules()
    await auth.login('ana', 'x')
    const res = await api.authFetch('/assistant/context')
    expect(res.status).toBe(200)
    const refreshCall = calls.find((c) => c.url.endsWith('/auth/refresh'))!
    expect(refreshCall.body).toEqual({ refresh_token: 'ref-1', device_id: await auth.getDeviceId() })
  })

  it('refresh 401 emits auth:expired', async () => {
    mockFetch((url) => {
      if (url.endsWith('/auth/login')) return json(200, LOGIN_OK)
      return json(401, { detail: 'Sessão expirada. Entre novamente.' })
    })
    const { auth, api } = await freshModules()
    await auth.login('ana', 'x')
    const expired = vi.fn()
    window.addEventListener('auth:expired', expired)
    const res = await api.authFetch('/assistant/context')
    window.removeEventListener('auth:expired', expired)
    expect(res.status).toBe(401)
    expect(expired).toHaveBeenCalledTimes(1)
    expect(await auth.getAccessToken()).toBeNull()
  })

  it('network error while renewing keeps the login (no auth:expired)', async () => {
    mockFetch((url) => {
      if (url.endsWith('/auth/login')) return json(200, LOGIN_OK)
      if (url.endsWith('/auth/refresh')) throw new TypeError('Failed to fetch')
      return json(401, { detail: 'expired' })
    })
    const { auth, api } = await freshModules()
    await auth.login('ana', 'x')
    const expired = vi.fn()
    window.addEventListener('auth:expired', expired)
    const res = await api.authFetch('/assistant/context')
    window.removeEventListener('auth:expired', expired)
    expect(res.status).toBe(401)
    expect(expired).not.toHaveBeenCalled()
    expect(await auth.getAccessToken()).toBe('acc-1')
  })

  it('the phone is another device for another user or organization', async () => {
    mockFetch(() => json(200, LOGIN_OK))
    const { auth } = await freshModules()
    await auth.login('ana', 'x')
    const ana = await auth.getPhoneDeviceId()
    expect(ana).toBe(`${await auth.getDeviceId()}-u1-org-1`)
    mockFetch(() => json(200, { ...LOGIN_OK, user_id: 'u2-teste-juridico', organization_id: 'org-juridico' }))
    await auth.login('teste.juridico', 'x')
    const other = await auth.getPhoneDeviceId()
    expect(other).not.toBe(ana)
    expect(other.startsWith(await auth.getDeviceId())).toBe(true)
  })

  it('logout revokes the refresh token and clears the session', async () => {
    mockFetch((url) => (url.endsWith('/auth/login') ? json(200, LOGIN_OK) : new Response(null, { status: 204 })))
    const { auth } = await freshModules()
    await auth.login('ana', 'x')
    await auth.logout()
    expect(calls.at(-1)!.url).toMatch(/\/auth\/logout$/)
    expect(calls.at(-1)!.body).toEqual({ refresh_token: 'ref-1' })
    expect(await auth.getAccessToken()).toBeNull()
    expect(await auth.restore()).toBeNull()
  })
})

describe('bancos', () => {
  const BANCOS = [{ slug: 'producao', name: 'Produção' }, { slug: 'teste', name: 'Teste' }]

  it('login sends db and stores the bank', async () => {
    mockFetch(() => json(200, LOGIN_OK))
    const { auth } = await freshModules()
    await auth.login('ana', 'x', BANCOS[1])
    expect(calls[0].body.db).toBe('teste')
    expect(auth.currentDb()).toEqual(BANCOS[1])
    expect(auth.lastDb()).toBe('teste')
  })

  it('login without bank omits db', async () => {
    mockFetch(() => json(200, LOGIN_OK))
    const { auth } = await freshModules()
    await auth.login('ana', 'x')
    expect('db' in calls[0].body).toBe(false)
    expect(auth.currentDb().slug).toBe('producao')
  })

  it('lists databases and hides the select with one bank', async () => {
    mockFetch(() => json(200, BANCOS.slice(0, 1)))
    const { auth } = await freshModules()
    const list = await auth.listDatabases()
    expect(auth.showBancoSelect(list)).toBe(false)
    expect(auth.showBancoSelect(BANCOS)).toBe(true)
  })

  it('listDatabases fails soft', async () => {
    mockFetch(() => json(500, {}))
    const { auth } = await freshModules()
    expect(await auth.listDatabases()).toEqual([])
  })

  it('remembers the last choice if still active', async () => {
    const { auth } = await freshModules()
    localStorage.setItem('kpturi.last_db', 'teste')
    expect(auth.initialDb(BANCOS)?.slug).toBe('teste')
    localStorage.setItem('kpturi.last_db', 'sumiu')
    expect(auth.initialDb(BANCOS)?.slug).toBe('producao')
  })

  it('refresh (no access token) tells the server the session bank', async () => {
    mockFetch((url) => json(200, url.endsWith('/auth/refresh') ? { access_token: 'acc-2', refresh_token: 'ref-2' } : LOGIN_OK))
    const { auth } = await freshModules()
    await auth.login('ana', 'x', BANCOS[1])
    expect(calls[0].headers['X-KPTURI-DB']).toBe('teste')
    expect(await auth.refreshSession()).toBe('ok')
    const refresh = calls.find((c) => c.url.endsWith('/auth/refresh'))!
    expect(refresh.headers['X-KPTURI-DB']).toBe('teste')
  })

  it('restore brings the bank back', async () => {
    mockFetch(() => json(200, LOGIN_OK))
    const { auth } = await freshModules()
    await auth.login('ana', 'x', BANCOS[1])
    const again = await freshModules()
    await again.auth.restore()
    expect(again.auth.currentDb()).toEqual(BANCOS[1])
  })
})
