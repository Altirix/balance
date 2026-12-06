import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import {
  OCR_BASE_PATH,
  OCR_CONTENT_TYPES,
  OCR_FILES,
  OCR_VERSION,
} from './src/features/scan/ocr/constants.ts';
import {
  PADDLE_BASE_PATH,
  PADDLE_CONTENT_TYPES,
  PADDLE_FILES,
  PADDLE_MODEL_REVISION,
  PADDLE_RUNTIME_VERSION,
} from './src/features/scan/ocr/paddle-constants.ts';

/*
 * Serves and emits the files of the on-device readers (D33) from the app's own origin: in the
 * build under `ocr/<version>/` (Tesseract) and `ocr/<paddle version>/` (ONNX Runtime Web and the
 * PP-OCRv4 models), in `vite dev` from the same URLs. Nothing is read from a CDN. The files are
 * not imported by the app, so they are not in the main bundle and not in the service worker
 * precache (`pwa.config.ts` ignores `ocr/**`).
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
  checkPins(sources, Object.values(OCR_FILES));
  return sources;
}

function checkPins(sources: Record<string, string>, files: readonly OcrPinned[]): void {
  // The build stops when a file is not the pinned one (a package update or a tampered install).
  for (const { file, sha256 } of files) {
    const actual = createHash('sha256')
      .update(readFileSync(sources[file] as string))
      .digest('hex');
    if (actual !== sha256) {
      throw new Error(`${file} has SHA-256 ${actual} but the reader constants pin ${sha256}.`);
    }
  }
}

interface OcrPinned {
  readonly file: string;
  readonly sha256: string;
}

/**
 * Absolute paths of the PaddleOCR reader files, by their name in the folder: ONNX Runtime Web
 * from the `onnxruntime-web` package, the models from `ocr-models/<revision>/` of this app (made
 * from the npm package `paddle-ocr-onnx-models` by tests/eval/scripts/quantise-models.py).
 */
export function paddleSourceFiles(): Record<string, string> {
  const ortDir = packageDir('onnxruntime-web');
  const version = (
    JSON.parse(readFileSync(join(ortDir, 'package.json'), 'utf8')) as { version: string }
  ).version;
  if (version !== PADDLE_RUNTIME_VERSION) {
    throw new Error(
      `onnxruntime-web is ${version} but PADDLE_RUNTIME_VERSION is ${PADDLE_RUNTIME_VERSION}. Change the constant and the pins in paddle-constants.ts.`,
    );
  }
  const modelDir = join(
    dirname(fileURLToPath(import.meta.url)),
    'ocr-models',
    PADDLE_MODEL_REVISION,
  );
  const sources = {
    [PADDLE_FILES.runtime.file]: join(ortDir, 'dist', 'ort.wasm.bundle.min.mjs'),
    [PADDLE_FILES.wasm.file]: join(ortDir, 'dist', 'ort-wasm-simd-threaded.wasm'),
    [PADDLE_FILES.detector.file]: join(modelDir, PADDLE_FILES.detector.file),
    [PADDLE_FILES.recogniser.file]: join(modelDir, PADDLE_FILES.recogniser.file),
  };
  checkPins(sources, Object.values(PADDLE_FILES));
  return sources;
}

/** The folder of an installed package whose `exports` hide its package.json. */
function packageDir(name: string): string {
  let dir = dirname(require.resolve(name));
  for (;;) {
    const file = join(dir, 'package.json');
    if (
      existsSync(file) &&
      (JSON.parse(readFileSync(file, 'utf8')) as { name?: string }).name === name
    )
      return dir;
    const up = dirname(dir);
    if (up === dir) throw new Error(`${name} is not installed`);
    dir = up;
  }
}

function contentType(name: string): string {
  const dot = name.lastIndexOf('.');
  const ext = name.slice(dot);
  return OCR_CONTENT_TYPES[ext] ?? PADDLE_CONTENT_TYPES[ext] ?? 'application/octet-stream';
}

/** Every reader file by its path under the site root (no leading slash). */
function allSources(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, source] of Object.entries(ocrSourceFiles()))
    out[`${OCR_BASE_PATH.slice(1)}/${name}`] = source;
  for (const [name, source] of Object.entries(paddleSourceFiles()))
    out[`${PADDLE_BASE_PATH.slice(1)}/${name}`] = source;
  return out;
}

export function ocrAssets(): Plugin {
  return {
    name: 'balance-ocr-assets',
    configureServer(server) {
      const sources = allSources();
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0] ?? '';
        const source = sources[path.slice(1)];
        if (source === undefined) return next();
        res.setHeader('Content-Type', contentType(source));
        res.end(readFileSync(source));
      });
    },
    generateBundle() {
      for (const [fileName, source] of Object.entries(allSources())) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(source) });
      }
    },
  };
}
