import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { ocrAssets } from './ocr-assets.ts';
import { pwaOptions } from './pwa.config.ts';

export default defineConfig({
  plugins: [react(), ocrAssets(), VitePWA(pwaOptions)],
  build: {
    target: 'es2022',
    sourcemap: false,
  },
  server: {
    // Local API during development. The browser only talks to its own origin.
    proxy: { '/v1': 'http://localhost:3000' },
  },
});
