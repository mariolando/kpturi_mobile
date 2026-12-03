import preact from '@preact/preset-vite'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [preact()],
  define: { __APP_VERSION__: JSON.stringify('test') },
  test: { environment: 'jsdom', include: ['src/**/__tests__/**/*.test.ts?(x)'] },
})
