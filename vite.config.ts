import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  // relative paths so the build works at any URL (root or a sub-folder)
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['icons/icon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        name: 'Beer 1000',
        short_name: 'Beer 1000',
        description: 'Log beers with your mates and chase 1000 unique beers in a year.',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0b0b0b',
        theme_color: '#0b0b0b',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,json,webmanifest}'],
        navigateFallback: 'index.html',
        runtimeCaching: [
          {
            // signed photo URLs change their ?token= but never their content,
            // so cache by path: each photo downloads once per phone
            urlPattern: ({ url }) => url.pathname.includes('/storage/v1/object/sign/photos/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'photos',
              matchOptions: { ignoreSearch: true },
              expiration: { maxEntries: 1500, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // the barcode decoder (~1 MB, only for phones without a built-in
            // one): fetched on the first scan, not on install, then kept
            urlPattern: ({ url }) => url.pathname.endsWith('.wasm'),
            handler: 'CacheFirst',
            options: { cacheName: 'decoder', expiration: { maxEntries: 2 }, cacheableResponse: { statuses: [200] } },
          },
        ],
      },
    }),
  ],
  build: {
    target: 'es2020',
    sourcemap: false,
    // one ~170 KB (gzipped) bundle, precached by the service worker: after the
    // first visit the app opens offline, so splitting it would gain little
    chunkSizeWarningLimit: 700,
  },
});
