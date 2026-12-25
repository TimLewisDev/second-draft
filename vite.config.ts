import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

// The published app may only talk to its own files and to Claude. This stops any
// other script or host from receiving the manuscript or the API key.
const csp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self' https://api.anthropic.com",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

const contentSecurityPolicy = (): Plugin => ({
  name: 'content-security-policy',
  apply: 'build',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp }, injectTo: 'head-prepend' },
  ],
})

const built = new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })
// GitHub numbers every publish, which gives a version that is easy to read out and compare.
const version = { number: process.env.GITHUB_RUN_NUMBER ?? 'test', built }

/** A small file the installed app reads to find out what the newest version is. */
const versionFile = (): Plugin => ({
  name: 'version-file',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(version) })
  },
})

export default defineConfig({
  define: { __VERSION__: JSON.stringify(version) },
  // Relative paths work under https://<user>.github.io/<any-repository-name>/
  base: './',
  plugins: [
    react(),
    contentSecurityPolicy(),
    versionFile(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Second Draft',
        short_name: 'Second Draft',
        description: 'Read, edit and refine your book with an AI editor.',
        display: 'standalone',
        start_url: './',
        scope: './',
        background_color: '#f7f7f7',
        theme_color: '#f7f7f7',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png}'],
        maximumFileSizeToCacheInBytes: 5_000_000,
      },
    }),
  ],
  test: { environment: 'jsdom', include: ['tests/**/*.test.ts'] },
})
