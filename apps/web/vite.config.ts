import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { ocrAssets } from './ocr-assets.ts';
import { pwaOptions } from './pwa.config.ts';

// `@balance/core` is a pure library (no registration at import time) but does not declare
// `sideEffects: false`, so unused modules such as the import and receipt readers would stay in
// the bundle. Say so here; this is the config, not the packages.
const treeshake = {
  moduleSideEffects: (id: string) => !/[\\/]packages[\\/]core[\\/]src[\\/]/.test(id),
};

export default defineConfig({
  plugins: [react(), ocrAssets(), VitePWA(pwaOptions)],
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      treeshake,
    },
  },
  // The PaddleOCR worker is a module worker: it loads ONNX Runtime with a dynamic import from the
  // app's own origin (`/ocr/<paddle version>/`), which a classic worker cannot do.
  worker: { format: 'es', rollupOptions: { treeshake } },
  server: {
    // Local API during development. The browser only talks to its own origin.
    proxy: { '/v1': 'http://localhost:3000' },
  },
});
