import { execSync } from 'node:child_process'
import preact from '@preact/preset-vite'
import { defineConfig, type Plugin } from 'vite'

const builtAt = new Date().toISOString()

/** Git short sha, or a timestamp when git is not available (e.g. no .git). */
function resolveVersion(): string {
  try {
    const sha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    if (sha) return sha
  } catch {
    // not a git checkout
  }
  return builtAt.replace(/\D/g, '').slice(0, 14)
}
const version = resolveVersion()

/** Emits dist/version.json — polled by the app to reload itself after an update. */
function versionFile(): Plugin {
  return {
    name: 'kbox-version-file',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version, builtAt }) + '\n' })
    },
  }
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [preact(), versionFile()],
  define: { __APP_VERSION__: JSON.stringify(version) },
})
