import { useEffect, useState } from 'preact/hooks'
import { LogIn } from 'lucide-react'
import { initialDb, listDatabases, login, showBancoSelect, type Banco, type Me } from '../lib/auth'
import { ForgotPassword } from './ForgotPassword'

/** Username + password, in the kiosk's look. Uses the device keyboard. */
export function LoginScreen({ onLogin, notice }: { onLogin: (me: Me) => void; notice?: string }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(notice ?? '')
  const [forgot, setForgot] = useState(false)
  const [bancos, setBancos] = useState<Banco[]>([])
  const [slug, setSlug] = useState('')
  useEffect(() => {
    void listDatabases().then((list) => {
      setBancos(list)
      setSlug(initialDb(list)?.slug ?? '')
    })
  }, [])

  if (forgot) return <ForgotPassword onBack={() => setForgot(false)} />

  const submit = async (e: Event) => {
    e.preventDefault()
    if (!username.trim() || !password) return setError('Informe usuário e senha.')
    setBusy(true)
    setError('')
    try {
      onLogin(await login(username.trim(), password, bancos.find((b) => b.slug === slug)))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível entrar.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth-shell">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-brand" aria-hidden="true" />
        <h1>KPTURI Assistente</h1>
        <p className="auth-sub">Entre com o mesmo usuário do portal.</p>
        {showBancoSelect(bancos) && (
          <label>
            <span>Banco</span>
            <select value={slug} onChange={(e) => setSlug(e.currentTarget.value)}>
              {bancos.map((b) => <option key={b.slug} value={b.slug}>{b.name}</option>)}
            </select>
          </label>
        )}
        <label>
          <span>Usuário ou e-mail</span>
          <input
            value={username}
            onInput={(e) => setUsername(e.currentTarget.value)}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            inputMode="email"
            enterKeyHint="next"
          />
        </label>
        <label>
          <span>Senha</span>
          <input
            type="password"
            value={password}
            onInput={(e) => setPassword(e.currentTarget.value)}
            autoComplete="current-password"
            enterKeyHint="go"
          />
        </label>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button className="auth-primary" type="submit" disabled={busy}>
          <LogIn size={20} /> {busy ? 'Entrando…' : 'Entrar'}
        </button>
        <button className="auth-link" type="button" onClick={() => setForgot(true)}>Esqueci a senha</button>
      </form>
    </main>
  )
}
