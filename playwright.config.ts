import { defineConfig, devices } from '@playwright/test'

const local = process.env.CHROMIUM_PATH
const ipad = devices['iPad Pro 11 landscape']
const upright = devices['iPad Pro 11']
const chromium = { defaultBrowserType: 'chromium' as const, browserName: 'chromium' as const, launchOptions: { executablePath: local } }

export default defineConfig({
  testDir: 'e2e',
  workers: 2,
  timeout: 20_000,
  use: { actionTimeout: 5_000, baseURL: 'http://localhost:4173', serviceWorkers: 'block' },
  webServer: { command: 'npx vite preview --port 4173 --strictPort', url: 'http://localhost:4173' },
  // GitHub runs these in WebKit, the engine Safari uses. Set CHROMIUM_PATH to run them in a local Chromium.
  projects: [
    { name: 'ipad-landscape', use: { ...ipad, ...(local && chromium) } },
    { name: 'ipad-upright', use: { ...upright, ...(local && chromium) } },
  ],
})
