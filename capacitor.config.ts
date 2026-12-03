import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'br.com.kpturi.assistente',
  appName: 'KPTURI Assistente',
  webDir: 'dist',
  android: { minWebViewVersion: 80 },
}

export default config
