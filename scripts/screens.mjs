// Prints of the main screens at phone and tablet sizes, against a mocked API.
// Fails if any screen scrolls horizontally. Usage: npm run build && node scripts/screens.mjs [outDir]
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'

const WIN = process.platform === 'win32'
const OUT = process.argv[2] || (WIN ? 'C:\\Users\\User\\Downloads\\kpturi-mobile-prints' : '/mnt/c/Users/User/Downloads/kpturi-mobile-prints')
const PORT = 4179
const SIZES = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet-portrait', width: 820, height: 1180 },
  { name: 'tablet-landscape', width: 1180, height: 820 },
]

const ORG = { id: 'org-1', name: 'Câmara Municipal de Exemplo', code: 'CME', vertical: 'legislativo', mic_control_mode: 'auto', tipos: [{ value: 'ordinaria', label: 'Ordinária' }, { value: 'extraordinaria', label: 'Extraordinária' }] }
const CONTEXT = { organizations: [ORG, { ...ORG, id: 'org-2', name: 'Hospital Central' }], devices: [], wake_word: 'KPTURI', device_name: 'KPTURI', voice_enabled: false }
const SETUP_STATE = { step: 'confirmar', tipo: 'ordinaria', tipo_label: 'Ordinária', cliente: null, presidente: { name: 'Ana Souza' }, quantidade: 4, shared_mic: true, participants: [{ name: 'Ana Souza', role: 'presidente', mic_number: 1 }, { name: 'Bruno Lima', role: 'participante', mic_number: 1 }, { name: 'Carla Dias', role: 'participante', mic_number: 1 }, { name: 'Davi Reis', role: 'participante', mic_number: 1 }], pending: [], done: false }

async function mockApi(page) {
  let setupTurns = 0
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url())
    const p = url.pathname.replace(/^.*\/api\/v1/, '')
    const ok = (body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    if (p === '/auth/login') return ok({ access_token: 'a', refresh_token: 'r', user_id: 'u1', username: 'ana', name: 'Ana Souza', role: 'user', organization_id: 'org-1' })
    if (p.startsWith('/assistant/context')) return ok(CONTEXT)
    if (p === '/mobile/users') return ok([{ id: 'u1', name: 'Ana Souza' }, { id: 'u2', name: 'Bruno Lima' }])
    if (p === '/assistant/setup/start') return ok({ session_id: 's1', title: 'Sessão Ordinária nº 12', guest_links: [] })
    if (p.startsWith('/assistant/setup')) {
      setupTurns += 1
      return ok({ state: { ...SETUP_STATE, done: setupTurns > 1 }, reply: setupTurns > 1 ? 'Iniciando.' : 'Tudo pronto. Posso iniciar?' })
    }
    if (p.startsWith('/assistant/session/')) return ok({ session_id: 's1', status: 'active' })
    if (p.startsWith('/assistant/interpret')) return ok({ draft: {}, missing_fields: [], reply: 'Certo.' })
    return ok({})
  })
}

async function noHorizontalScroll(page, label) {
  const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }))
  if (sw > iw) throw new Error(`${label}: rolagem horizontal (${sw} > ${iw})`)
}

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore', shell: WIN })
await new Promise((r) => setTimeout(r, 2500))
mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch({ ...(WIN ? { channel: 'chrome' } : {}), args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] })
let failed = false
try {
  for (const size of SIZES) {
    const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 1, hasTouch: true })
    const page = await ctx.newPage()
    await mockApi(page)
    const shot = async (screen) => {
      await page.waitForTimeout(700)
      await page.screenshot({ path: `${OUT}/${size.name}-${screen}.png` })
      try { await noHorizontalScroll(page, `${size.name}/${screen}`) } catch (e) { failed = true; console.error(String(e)) }
    }
    await page.goto(`http://localhost:${PORT}/`)
    await page.waitForSelector('.auth-card')
    await shot('login')
    await page.fill('input[autocomplete=username]', 'ana')
    await page.fill('input[type=password]', 'x')
    await page.click('.auth-primary')
    await page.waitForSelector('.shell', { timeout: 10000 })
    await shot('home')
    await page.click('.more-menu-toggle')
    await shot('menu')
    await page.click('text=Testar microfones')
    await page.waitForTimeout(4500)
    await shot('mic-check-turn')
    await page.waitForSelector('.mic-check-results', { timeout: 15000 })
    await shot('mic-check-result')
    await page.click('.sheet-head .icon-button')
    await page.click('.more-menu-toggle')
    await page.click('text=Hub de microfones')
    await page.click('.hub-switch input')
    await shot('hub')
    await page.click('.hub-switch input') // off again: the rest of the run uses the phone mic
    await page.click('.sheet-head .icon-button')
    await page.click('.more-menu-toggle')
    await page.click('text=Iniciar reunião')
    await shot('draft')
    await page.waitForSelector('.ready-card', { timeout: 10000 })
    await shot('ready')
    await page.click('.ready-start')
    await page.waitForTimeout(1500)
    await shot('running')
    await ctx.close()
  }
} finally {
  await browser.close()
  if (WIN) spawn('taskkill', ['/pid', String(server.pid), '/T', '/F'])
  else server.kill()
}
console.log(failed ? 'FALHOU: há telas com rolagem horizontal' : `ok: prints em ${OUT}`)
process.exit(failed ? 1 : 0)
