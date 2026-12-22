import type { VitePWAOptions } from 'vite-plugin-pwa';
import { PADDLE_CACHE_NAME } from './src/features/scan/ocr/paddle-constants.ts';
import { PDF_CACHE_NAME } from './src/features/scan/pdf/constants.ts';

/**
 * PWA settings: web app manifest and the Workbox precache for the app shell.
 * Update flow is prompt-style: a new worker waits until the member accepts it,
 * so the page never reloads while someone is typing.
 * No runtime caching of API responses. The only runtime caches are the device reader (`/ocr/`)
 * and pdf.js (its code chunk, its worker and its data files under `/pdfjs/`).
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
    background_color: '#fafaf8',
    theme_color: '#fafaf8',
    icons: [
      { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
    ],
  },
  workbox: {
    // Shows notifications (D61).
    importScripts: ['push-sw.js'],
    // The self-hosted fonts (woff2) are in the precache, so the app keeps its type offline.
    globPatterns: ['**/*.{js,css,html,svg,png,webmanifest,woff2}'],
    // The device reader (D33) is lazy: its files are fetched at the first scan (about 21 MB for
    // PaddleOCR), then kept by the runtime cache below. They are never in the precache.
    // pdf.js (13.6) is lazy too: its code chunk, its worker and its data files are fetched at the
    // first PDF and kept by the pdf.js cache below.
    globIgnores: [
      'push-sw.js',
      'ocr/**',
      'pdfjs/**',
      'assets/pdfjs-*.js',
      'assets/pdf.worker-*.js',
    ],
    runtimeCaching: [
      {
        // The PaddleOCR reader: same origin and its version folder only. Workbox copies this
        // function into the worker as text, so it cannot use a name from this file: the literal
        // is the same as `PADDLE_BASE_PATH` (`ocr-assets.test.ts` checks that). A new reader adds
        // a route like this one for its folder and cache.
        urlPattern: ({ url, sameOrigin }: { url: URL; sameOrigin: boolean }) =>
          sameOrigin && url.pathname.startsWith('/ocr/ppocrv4-en-1-ort1.31.1/'),
        handler: 'CacheFirst',
        options: { cacheName: PADDLE_CACHE_NAME, cacheableResponse: { statuses: [200] } },
      },
      {
        // pdf.js: the data files of its version folder (the literal is `PDF_ASSET_BASE`,
        // `pdf-assets.test.ts` checks that), and its code chunk and worker, whose names carry a
        // content hash.
        urlPattern: ({ url, sameOrigin }: { url: URL; sameOrigin: boolean }) =>
          sameOrigin &&
          (url.pathname.startsWith('/pdfjs/6.5.438/') ||
            /^\/assets\/(pdfjs|pdf\.worker)-[\w-]+\.js$/.test(url.pathname)),
        handler: 'CacheFirst',
        options: { cacheName: PDF_CACHE_NAME, cacheableResponse: { statuses: [200] } },
      },
    ],
    navigateFallback: '/index.html',
    // Never serve the app shell for API calls.
    navigateFallbackDenylist: [/^\/v1\//],
    cleanupOutdatedCaches: true,
    clientsClaim: false,
    skipWaiting: false,
  },
};
