import type { VitePWAOptions } from 'vite-plugin-pwa';

/**
 * PWA settings: web app manifest and the Workbox precache for the app shell.
 * Update flow is prompt-style: a new worker waits until the member accepts it,
 * so the page never reloads while someone is typing.
 * No runtime caching of API responses yet.
 */
export const pwaOptions: Partial<VitePWAOptions> = {
  registerType: 'prompt',
  // Registration is done by src/app/pwa.ts, so no extra script is injected.
  injectRegister: false,
  includeAssets: ['icon.svg'],
  manifest: {
    name: 'Balance',
    short_name: 'Balance',
    description: 'Split bills with friends. Works offline. No accounts.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#f6f7f9',
    theme_color: '#1f3a5f',
    icons: [
      { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
    ],
  },
  workbox: {
    globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
    navigateFallback: '/index.html',
    // Never serve the app shell for API calls.
    navigateFallbackDenylist: [/^\/api\//],
    cleanupOutdatedCaches: true,
    clientsClaim: false,
    skipWaiting: false,
  },
};
