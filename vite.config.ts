import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  test: {
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    exclude: ['**/.codex-snapshots/**']
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      devOptions: {
        enabled: true
      },
      workbox: {
        navigateFallback: '/index.html',
        globPatterns: [
          '**/*.{js,wasm,css,html}',
          '**/day-ring-*.webp',
          '**/instrument-*.webp',
          '**/instrument-*.woff',
          '**/instrument-*.woff2',
          '**/instrument-*.ttf'
        ]
      },
      manifest: {
        name: 'TaskMan PWA',
        short_name: 'TaskMan',
        start_url: '.',
        display: 'standalone',
        theme_color: '#0f172a',
        background_color: '#0b1220',
        icons: [
          {
            src: '/icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: '/icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png'
          }
        ]
      }
    })
  ]
});
