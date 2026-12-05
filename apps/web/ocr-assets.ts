import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';
import {
  OCR_BASE_PATH,
  OCR_CONTENT_TYPES,
  OCR_FILES,
  OCR_VERSION,
} from './src/features/scan/ocr/constants.ts';

/*
 * Serves and emits the files of the on-device reader (D33) from the app's own origin: in the
 * build under `ocr/<version>/`, in `vite dev` from the same URLs. Nothing is read from a CDN.
 * The files are not imported by the app, so they are not in the main bundle and not in the
 * service worker precache (`pwa.config.ts` ignores `ocr/**`).
 */

const require = createRequire(import.meta.url);

/** Absolute paths of the source files in node_modules, by the name they get in the folder. */
export function ocrSourceFiles(): Record<string, string> {
  const tesseractDir = dirname(require.resolve('tesseract.js/package.json'));
  const version = (
    JSON.parse(readFileSync(join(tesseractDir, 'package.json'), 'utf8')) as {
      version: string;
    }
  ).version;
  if (version !== OCR_VERSION) {
    throw new Error(
      `tesseract.js is ${version} but OCR_VERSION is ${OCR_VERSION}. Change the constant and the sizes in constants.ts.`,
    );
  }
  const coreDir = dirname(
    createRequire(join(tesseractDir, 'package.json')).resolve('tesseract.js-core/package.json'),
  );
  const dataDir = dirname(
    require.resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'),
  );
  const sources = {
    [OCR_FILES.loader.file]: join(tesseractDir, 'dist', 'tesseract.esm.min.js'),
    [OCR_FILES.worker.file]: join(tesseractDir, 'dist', 'worker.min.js'),
    [OCR_FILES.coreSimd.file]: join(coreDir, OCR_FILES.coreSimd.file),
    [OCR_FILES.corePlain.file]: join(coreDir, OCR_FILES.corePlain.file),
    [OCR_FILES.data.file]: join(dataDir, OCR_FILES.data.file),
  };
  // The build stops when a file is not the pinned one (a package update or a tampered install).
  for (const { file, sha256 } of Object.values(OCR_FILES)) {
    const actual = createHash('sha256')
      .update(readFileSync(sources[file] as string))
      .digest('hex');
    if (actual !== sha256) {
      throw new Error(`${file} has SHA-256 ${actual} but OCR_FILES pins ${sha256}.`);
    }
  }
  return sources;
}

function contentType(name: string): string {
  const dot = name.lastIndexOf('.');
  return OCR_CONTENT_TYPES[name.slice(dot)] ?? 'application/octet-stream';
}

export function ocrAssets(): Plugin {
  return {
    name: 'balance-ocr-assets',
    configureServer(server) {
      const sources = ocrSourceFiles();
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0] ?? '';
        if (!path.startsWith(`${OCR_BASE_PATH}/`)) return next();
        const source = sources[path.slice(OCR_BASE_PATH.length + 1)];
        if (source === undefined) return next();
        res.setHeader('Content-Type', contentType(source));
        res.end(readFileSync(source));
      });
    },
    generateBundle() {
      for (const [name, source] of Object.entries(ocrSourceFiles())) {
        this.emitFile({
          type: 'asset',
          fileName: `${OCR_BASE_PATH.slice(1)}/${name}`,
          source: readFileSync(source),
        });
      }
    },
  };
}
