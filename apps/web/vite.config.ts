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
    rollupOptions: {
      // `@balance/core` and `@balance/schema` are pure libraries (no registration at import time)
      // but do not declare `sideEffects: false`, so unused modules such as the import and receipt
      // readers would stay in the first load. Say so here; this is the config, not the packages.
      treeshake: {
        moduleSideEffects: (id) => !/[\\/]packages[\\/](core|schema)[\\/]src[\\/]/.test(id),
      },
    },
  },
  server: {
    // Local API during development. The browser only talks to its own origin.
    proxy: { '/v1': 'http://localhost:3000' },
  },
});
