import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join } from 'node:path';
import type { Plugin } from 'vite';
import { PDF_ASSET_BASE, PDF_VERSION } from './src/features/scan/pdf/constants.ts';

/*
 * Serves and emits the data files of pdf.js (02 Architecture 13.6) from the app's own origin,
 * under `pdfjs/<version>/`: the standard fonts, the character maps, the image decoders
 * (WebAssembly) and the colour profiles, with their licence files. In `vite dev` from the same
 * URLs. Nothing is read from a CDN. The app does not import these files, so they are not in a
 * bundle and not in the service worker precache (`pwa.config.ts` ignores `pdfjs/**`); a runtime
 * cache keeps each one after its first use.
 *
 * Left out: the scripting engine (`quickjs-eval.*`, PDF JavaScript is never run) and the decoders
 * written in JavaScript for browsers with no WebAssembly (`*_nowasm_fallback.js`).
 */

const require = createRequire(import.meta.url);

/** The folders of the package that are copied. */
const FOLDERS = ['standard_fonts', 'cmaps', 'wasm', 'iccs'] as const;

/** True for a file of a copied folder that is not shipped. */
export function pdfFileLeftOut(name: string): boolean {
  return (
    name.startsWith('quickjs') || name.endsWith('_nowasm_fallback.js') || name.includes('QUICKJS')
  );
}

const CONTENT_TYPES: Record<string, string> = {
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.icc': 'application/vnd.iccprofile',
};

/** Absolute paths of the files, by their path under the site root (no leading slash). */
export function pdfSourceFiles(): Record<string, string> {
  const dir = dirname(require.resolve('pdfjs-dist/package.json'));
  const { version } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
    version: string;
  };
  if (version !== PDF_VERSION) {
    throw new Error(
      `pdfjs-dist is ${version} but PDF_VERSION is ${PDF_VERSION}. Change the constant and the cache route in pwa.config.ts.`,
    );
  }
  const base = PDF_ASSET_BASE.slice(1);
  const out: Record<string, string> = { [`${base}LICENSE`]: join(dir, 'LICENSE') };
  for (const folder of FOLDERS) {
    for (const name of readdirSync(join(dir, folder))) {
      if (pdfFileLeftOut(name)) continue;
      out[`${base}${folder}/${name}`] = join(dir, folder, name);
    }
  }
  return out;
}

function contentType(path: string): string {
  const ext = extname(path);
  return ext === ''
    ? 'text/plain; charset=utf-8'
    : (CONTENT_TYPES[ext] ?? 'application/octet-stream');
}

export function pdfAssets(): Plugin {
  return {
    name: 'balance-pdf-assets',
    configureServer(server) {
      const sources = pdfSourceFiles();
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0] ?? '';
        const source = sources[path.slice(1)];
        if (source === undefined) return next();
        res.setHeader('Content-Type', contentType(source));
        res.end(readFileSync(source));
      });
    },
    generateBundle() {
      for (const [fileName, source] of Object.entries(pdfSourceFiles())) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(source) });
      }
    },
  };
}
