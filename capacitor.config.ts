import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'br.com.kpturi.assistente',
  appName: 'KPTURI Assistente',
  webDir: 'dist',
  android: {
    minWebViewVersion: 80,
    // Android 15 draws apps under the status/navigation bars and the WebView
    // doesn't report those insets to CSS: keep the WebView between the bars.
    adjustMarginsForEdgeToEdge: 'force',
  },
}

export default config
