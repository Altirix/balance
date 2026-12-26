import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { inlineFavicon } from './favicon.ts';
import { preloadFirstScreen } from './first-load.ts';
import { ocrAssets } from './ocr-assets.ts';
import { pdfAssets } from './pdf-assets.ts';
import { pwaOptions } from './pwa.config.ts';

// `@balance/core` and `@balance/receipt-reader` are pure libraries (no registration at import
// time) but do not declare `sideEffects: false`, so unused modules such as the import and receipt
// readers would stay in the bundle. Say so here; this is the config, not the packages.
const treeshake = {
  moduleSideEffects: (id: string) =>
    !/[\\/]packages[\\/](core|receipt-reader)[\\/]src[\\/]/.test(id),
};

export default defineConfig({
  plugins: [
    react(),
    inlineFavicon(),
    preloadFirstScreen(),
    ocrAssets(),
    pdfAssets(),
    VitePWA(pwaOptions),
  ],
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      treeshake,
      output: {
        // pdf.js gets a name of its own, so the service worker leaves it out of the precache
        // (`pwa.config.ts`): it is fetched at the first PDF and cached then.
        chunkFileNames: (chunk) =>
          chunk.moduleIds.some((id) => id.includes('/pdfjs-dist/'))
            ? 'assets/pdfjs-[hash].js'
            : 'assets/[name]-[hash].js',
      },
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
