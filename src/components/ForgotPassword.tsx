import { useState } from 'preact/hooks'
import { ArrowLeft, Mail } from 'lucide-react'
import { forgotPassword } from '../lib/auth'

export function ForgotPassword({ onBack }: { onBack: () => void }) {
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e: Event) => {
    e.preventDefault()
    if (!email.trim()) return setError('Informe o seu e-mail.')
    setBusy(true)
    setError('')
    try {
      await forgotPassword(email.trim())
      setSent(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível enviar o link.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth-shell">
      <form className="auth-card" onSubmit={submit}>
        <h1>Esqueci a senha</h1>
        {sent ? (
          <p className="auth-sub">Se o e-mail estiver cadastrado, você vai receber um link para criar uma senha nova.</p>
        ) : (
          <>
            <p className="auth-sub">Enviamos um link para criar uma senha nova.</p>
            <label>
              <span>E-mail</span>
              <input
                type="email"
                value={email}
                onInput={(e) => setEmail(e.currentTarget.value)}
                autoComplete="email"
                autoCapitalize="none"
                inputMode="email"
                enterKeyHint="send"
              />
            </label>
            {error && <p className="auth-error" role="alert">{error}</p>}
            <button className="auth-primary" type="submit" disabled={busy}>
              <Mail size={20} /> {busy ? 'Enviando…' : 'Enviar link'}
            </button>
          </>
        )}
        <button className="auth-link" type="button" onClick={onBack}><ArrowLeft size={16} /> Voltar</button>
      </form>
    </main>
  )
}
