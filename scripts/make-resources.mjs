// Renders the app icon and splash (orb + waveform, the kiosk's look) to PNG
// for `npx @capacitor/assets generate`. Usage: node scripts/make-resources.mjs
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'

const WIN = process.platform === 'win32'
const OUT = new URL('../resources/', import.meta.url)
mkdirSync(OUT, { recursive: true })

const wave = (stroke) => `<svg viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/></svg>`
const orb = (size) => `<div style="width:${size}px;height:${size}px;border-radius:50%;
  background:radial-gradient(circle at 34% 28%, #ffffff 0%, #e7dcff 22%, #a374f6 55%, #7c3aed 78%, #5b21b6 100%);
  box-shadow:0 ${size * 0.08}px ${size * 0.3}px rgba(91,33,182,.45), inset 0 -${size * 0.06}px ${size * 0.12}px rgba(242,145,127,.55);
  display:grid;place-items:center"><div style="width:${size * 0.5}px;height:${size * 0.5}px">${wave('rgba(255,255,255,.95)')}</div></div>`

const pages = {
  'icon-only.png': { size: 1024, html: `<div style="width:1024px;height:1024px;display:grid;place-items:center;background:linear-gradient(145deg,#f8f5ff 0%,#e7dcff 55%,#ffd9cf 100%)">${orb(700)}</div>` },
  'icon-foreground.png': { size: 1024, transparent: true, html: `<div style="width:1024px;height:1024px;display:grid;place-items:center">${orb(560)}</div>` },
  'icon-background.png': { size: 1024, html: `<div style="width:1024px;height:1024px;background:linear-gradient(145deg,#f8f5ff 0%,#e7dcff 55%,#ffd9cf 100%)"></div>` },
  'splash.png': { size: 2732, html: `<div style="width:2732px;height:2732px;display:grid;place-items:center;background:radial-gradient(circle at 20% 10%,#e7dcff,transparent 55%),radial-gradient(circle at 90% 90%,#a5d8ff,transparent 50%),#f8f5ff">${orb(620)}</div>` },
  'splash-dark.png': { size: 2732, html: `<div style="width:2732px;height:2732px;display:grid;place-items:center;background:#1c1530">${orb(620)}</div>` },
}

const browser = await chromium.launch(WIN ? { channel: 'chrome' } : {})
try {
  for (const [name, p] of Object.entries(pages)) {
    const page = await browser.newPage({ viewport: { width: p.size, height: p.size }, deviceScaleFactor: 1 })
    await page.setContent(`<html><body style="margin:0;background:transparent">${p.html}</body></html>`)
    await page.screenshot({ path: new URL(name, OUT).pathname.replace(/^\/([A-Z]:)/, '$1'), omitBackground: Boolean(p.transparent) })
    await page.close()
    console.log('ok', name)
  }
} finally {
  await browser.close()
}
