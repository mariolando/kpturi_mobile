import { useEffect, useState } from 'preact/hooks'
import { KeyRound, LogOut, ShieldCheck, X } from 'lucide-react'
import { kpturiApi, type OfflineAdminSecret } from '../lib/api'
import {
  cacheOfflineSecret,
  clearAdminSession,
  loadAdminSession,
  saveAdminSession,
  verifyOfflinePassword,
  type AdminSession,
} from '../lib/adminAuth'
import type { MicHub } from '../lib/micHub'
import { HubSettingsButton } from './HubSettings'

export type AdminStart = { challengeId: string; adminName: string; destination: string } | null

type Step = 'identify' | 'code' | 'offline' | 'settings'

/**
 * "Acesso ADM KPTURI" of this KBOX. Online: mobile number (typed on the
 * virtual keyboard) or the spoken request, then the 6-digit code sent by
 * e-mail (2FA). Offline: the offline admin password, checked locally.
 * Once in: KBOX settings (name = wake word, offline password, automix).
 */
export function AdminDialog({
  deviceId,
  deviceName,
  connected,
  offlineSecret,
  start,
  hub,
  onClose,
  onDeviceUpdated,
}: {
  deviceId: string
  deviceName: string
  connected: boolean
  offlineSecret: OfflineAdminSecret | null
  start: AdminStart
  hub: MicHub | null
  onClose: () => void
  onDeviceUpdated: () => void
}) {
  const [session, setSession] = useState<AdminSession | null>(loadAdminSession)
  const [step, setStep] = useState<Step>(() => (loadAdminSession() ? 'settings' : start ? 'code' : connected ? 'identify' : 'offline'))
  const [challenge, setChallenge] = useState(start)
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState(deviceName)
  const [newPass, setNewPass] = useState('')
  const [newPass2, setNewPass2] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => setName(deviceName), [deviceName])

  const fail = (e: unknown) => setError(e instanceof Error ? e.message : 'Erro inesperado')
  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await fn()
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  const enter = (s: AdminSession) => {
    saveAdminSession(s)
    setSession(s)
    setStep('settings')
  }

  const sendCode = () =>
    run(async () => {
      const r = await kpturiApi.adminChallenge({ device_id: deviceId, phone })
      setChallenge({ challengeId: r.challenge_id, adminName: r.admin_name, destination: r.destination })
      setStep('code')
    })

  const verifyCode = () =>
    run(async () => {
      if (!challenge) return
      const r = await kpturiApi.adminVerify({ challenge_id: challenge.challengeId, code })
      enter({ name: r.admin_name, token: r.token, offline: false, expiresAt: Date.parse(r.expires_at) })
    })

  const verifyOffline = () =>
    run(async () => {
      if (!offlineSecret) throw new Error('Senha offline não definida neste KBOX. Conecte à internet para entrar.')
      if (!(await verifyOfflinePassword(password, offlineSecret))) throw new Error('Senha incorreta')
      enter({ name: 'Administrador (offline)', token: null, offline: true, expiresAt: Date.now() + 15 * 60_000 })
    })

  const saveName = () =>
    run(async () => {
      if (!session?.token) throw new Error('Renomear exige conexão com o servidor.')
      await kpturiApi.adminDevice(session.token, { device_id: deviceId, name })
      setNotice(`Nome salvo. Agora o KBOX acorda com “${name}”.`)
      onDeviceUpdated()
    })

  const savePassword = () =>
    run(async () => {
      if (!session?.token) throw new Error('Definir a senha offline exige conexão com o servidor.')
      if (newPass.length < 6) throw new Error('A senha deve ter ao menos 6 caracteres')
      if (newPass !== newPass2) throw new Error('As senhas não conferem')
      const r = await kpturiApi.adminDevice(session.token, { device_id: deviceId, offline_password: newPass })
      cacheOfflineSecret(r.offline_admin)
      setNewPass('')
      setNewPass2('')
      setNotice('Senha offline atualizada.')
    })

  const logout = () => {
    clearAdminSession()
    onClose()
  }

  return (
    <section className="confirm-overlay" role="dialog" aria-modal="true">
      <div className="confirm-card glass admin-card">
        <div className="confirm-head">
          {step === 'settings' ? <ShieldCheck size={28} /> : <KeyRound size={28} />}
          <div>
            <p className="eyebrow">{step === 'settings' ? `Administrador · ${session?.name ?? ''}` : 'Acesso do administrador KPTURI'}</p>
            <h2>{step === 'settings' ? 'Configurações do KBOX' : 'Identifique-se'}</h2>
          </div>
          <button type="button" className="icon-button admin-close" onClick={onClose} aria-label="Fechar"><X size={20} /></button>
        </div>

        {step === 'identify' && (
          <div className="admin-body">
            <label className="admin-field">
              <small>Seu celular / telefone</small>
              <input type="tel" inputMode="tel" value={phone} onInput={(e) => setPhone((e.target as HTMLInputElement).value)} placeholder="(71) 99999-9999" />
            </label>
            <p className="hint-text">Ou diga: “acesso do administrador”, seguido do seu nome. Enviaremos um código de confirmação.</p>
            <div className="confirm-actions">
              {offlineSecret && <button className="secondary" onClick={() => setStep('offline')}>Usar senha offline</button>}
              <button className="primary-action" disabled={busy || phone.replace(/\D/g, '').length < 8} onClick={sendCode}>Enviar código</button>
            </div>
          </div>
        )}

        {step === 'code' && challenge && (
          <div className="admin-body">
            <p>{challenge.adminName}, enviamos um código de 6 dígitos para {challenge.destination || 'o seu e-mail'}.</p>
            <label className="admin-field">
              <small>Código</small>
              <input type="text" inputMode="numeric" maxLength={6} value={code} onInput={(e) => setCode((e.target as HTMLInputElement).value)} />
            </label>
            <div className="confirm-actions">
              <button className="secondary" onClick={() => setStep('identify')}>Voltar</button>
              <button className="primary-action" disabled={busy || code.replace(/\D/g, '').length !== 6} onClick={verifyCode}>Confirmar</button>
            </div>
          </div>
        )}

        {step === 'offline' && (
          <div className="admin-body">
            <p>{connected ? 'Entre com a senha offline deste KBOX.' : 'Sem internet: entre com a senha offline deste KBOX.'}</p>
            <label className="admin-field">
              <small>Senha offline</small>
              <input type="password" value={password} onInput={(e) => setPassword((e.target as HTMLInputElement).value)} />
            </label>
            <div className="confirm-actions">
              {connected && <button className="secondary" onClick={() => setStep('identify')}>Usar código</button>}
              <button className="primary-action" disabled={busy || !password} onClick={verifyOffline}>Entrar</button>
            </div>
          </div>
        )}

        {step === 'settings' && (
          <div className="admin-body">
            <label className="admin-field">
              <small>Nome do KBOX (também é a palavra para acordá-lo)</small>
              <div className="admin-row">
                <input type="text" maxLength={24} value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
                <button className="primary-action" disabled={busy || session?.offline || name.trim().length < 2 || name.trim() === deviceName} onClick={saveName}>Salvar</button>
              </div>
            </label>
            <label className="admin-field">
              <small>Senha offline do administrador (usada quando o KBOX está sem internet)</small>
              <div className="admin-row">
                <input type="password" placeholder="Nova senha" value={newPass} onInput={(e) => setNewPass((e.target as HTMLInputElement).value)} />
                <input type="password" placeholder="Repita" value={newPass2} onInput={(e) => setNewPass2((e.target as HTMLInputElement).value)} />
                <button className="primary-action" disabled={busy || session?.offline || !newPass} onClick={savePassword}>Definir</button>
              </div>
            </label>
            {session?.offline && <p className="hint-text">Acesso offline: alterações que precisam do servidor ficam indisponíveis.</p>}
            {hub && <HubSettingsButton hub={hub} />}
            <div className="confirm-actions">
              <button className="secondary" onClick={logout}><LogOut size={18} /> Sair do modo administrador</button>
            </div>
          </div>
        )}

        {error && <p className="admin-error" role="alert">{error}</p>}
        {notice && <p className="admin-notice" role="status">{notice}</p>}
      </div>
    </section>
  )
}
