import { useEffect, useState } from 'preact/hooks'
import App from './App'
import { LoginScreen } from './components/LoginScreen'
import { OrgPicker } from './components/OrgPicker'
import { currentOrg, logout, restore, setAdminOrg, type Me } from './lib/auth'
import { applyOrganization, setPhoneDeviceId } from './lib/appHelpers'
import { getPhoneDeviceId } from './lib/auth'
import { ensureMicPermission } from './lib/micPermission'
import { presence } from './lib/meeting'
import { enableBackground } from './lib/background'

type Gate = { kind: 'loading' } | { kind: 'login'; notice?: string } | { kind: 'org'; me: Me } | { kind: 'app'; me: Me; org: string }

function next(me: Me): Gate {
  const org = currentOrg()
  if (me.role === 'admin' && !localStorage.getItem('kpturi.admin_org')) return { kind: 'org', me }
  return org ? { kind: 'app', me, org } : { kind: 'org', me }
}

/** Login → (admin: organization) → assistant. */
export function Root() {
  const [gate, setGate] = useState<Gate>({ kind: 'loading' })
  // Microphone asked once, before the assistant opens it (null = asking now).
  const [micAllowed, setMicAllowed] = useState<boolean | null>(null)
  useEffect(() => {
    if (gate.kind === 'app' && micAllowed === null) {
      void ensureMicPermission().then(async (ok) => {
        if (ok) await enableBackground(true)
        setMicAllowed(ok)
      })
    }
  }, [gate.kind, micAllowed])

  // The phone's device id depends on who is logged in and on the organization
  // (another login / the admin switching organizations = another device).
  const appKey = gate.kind === 'app' ? `${gate.me.id}|${gate.org}` : ''
  const [deviceFor, setDeviceFor] = useState('')
  useEffect(() => {
    if (!appKey) return
    applyOrganization(appKey.split('|')[1])
    void getPhoneDeviceId().then((id) => { setPhoneDeviceId(id); setDeviceFor(appKey) })
  }, [appKey])

  useEffect(() => {
    restore().then((me) => setGate(me ? next(me) : { kind: 'login' }))
    const expired = () => setGate({ kind: 'login', notice: 'Sua sessão expirou. Entre novamente.' })
    // Switching organization: the phone of the previous one goes offline right away.
    const changeOrg = () => {
      void presence.goOffline()
      setGate((g) => (g.kind === 'app' && g.me.role === 'admin' ? { kind: 'org', me: g.me } : g))
    }
    const signOut = () =>
      void presence.goOffline().then(() => enableBackground(false)).then(logout).then(() => setGate({ kind: 'login' }))
    window.addEventListener('auth:expired', expired)
    window.addEventListener('app:change-org', changeOrg)
    window.addEventListener('app:logout', signOut)
    return () => {
      window.removeEventListener('auth:expired', expired)
      window.removeEventListener('app:change-org', changeOrg)
      window.removeEventListener('app:logout', signOut)
    }
  }, [])

  if (gate.kind === 'loading') return <main className="auth-shell" />
  if (gate.kind === 'login') return <LoginScreen notice={gate.notice} onLogin={(me) => setGate(next(me))} />
  if (gate.kind === 'org') {
    return (
      <OrgPicker
        current={currentOrg()}
        onPick={(id) => { setAdminOrg(id); setGate({ kind: 'app', me: gate.me, org: id }) }}
        onLogout={() => void logout().then(() => setGate({ kind: 'login' }))}
      />
    )
  }
  if (micAllowed === null || deviceFor !== appKey) return <main className="auth-shell" />
  applyOrganization(gate.org)
  return <App key={gate.org} micAllowed={micAllowed} />
}
