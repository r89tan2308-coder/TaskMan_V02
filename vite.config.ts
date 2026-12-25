import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  // Only override the public timestamp when reproducing an existing build.
  define: {
    __TASKMAN_BUILD_ID__: JSON.stringify(new Date(process.env.TASKMAN_BUILD_TIME ?? Date.now()).toISOString())
  },
  test: {
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    exclude: ['**/.codex-snapshots/**']
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      devOptions: {
        enabled: true
      },
      workbox: {
        skipWaiting: false,
        // Serve precached lazy routes in the very first window, without reloading it.
        clientsClaim: true,
        navigateFallback: '/index.html',
        globPatterns: [
          '**/*.{js,wasm,css,html}',
          '**/parchment-*.webp',
          '**/geist-*.woff2',
          '**/vexa-*.webp',
          '**/day-ring-*.webp',
          '**/instrument-*.webp',
          '**/instrument-*.woff',
          '**/instrument-*.woff2',
          '**/instrument-*.ttf'
        ],
        // The opt-in 3D renderer is cached after use, not downloaded by every theme.
        globIgnores: ['**/StudioTodayCanvas-*.*', '**/basis_transcoder-*.*', 'retro3d/basis/**'],
        runtimeCaching: [
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && (
              url.pathname.startsWith('/studio3d/') ||
              url.pathname.startsWith('/retro3d/basis/') ||
              /\/assets\/basis_transcoder-[^/]+\.(js|wasm)$/.test(url.pathname) ||
              /\/assets\/StudioTodayCanvas-[^/]+\.(js|css)$/.test(url.pathname)
            ),
            handler: 'CacheFirst',
            options: {
              cacheName: 'taskman-studio3d-v1',
              expiration: { maxEntries: 24, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [200] }
            }
          }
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
