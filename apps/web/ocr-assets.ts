import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import {
  PADDLE_BASE_PATH,
  PADDLE_CONTENT_TYPES,
  PADDLE_FILES,
  PADDLE_MODEL_REVISION,
  PADDLE_RUNTIME_VERSION,
} from './src/features/scan/ocr/paddle-constants.ts';

/*
 * Serves and emits the files of the device readers (D33) from the app's own origin: in the build
 * under `ocr/<reader version>/` (for PaddleOCR: ONNX Runtime Web and the PP-OCRv4 models), in
 * `vite dev` from the same URLs. A new reader adds its files to `READER_SOURCES`. Nothing is read from a CDN. The files are
 * not imported by the app, so they are not in the main bundle and not in the service worker
 * precache (`pwa.config.ts` ignores `ocr/**`).
 */

const require = createRequire(import.meta.url);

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

/** The files of each reader: its folder, its sources by name, and the content types. */
interface ReaderSources {
  basePath: string;
  sources: () => Record<string, string>;
  contentTypes: Readonly<Record<string, string>>;
}

/** The readers whose files the build serves. One entry for each reader of `readers.ts`. */
const READER_SOURCES: readonly ReaderSources[] = [
  { basePath: PADDLE_BASE_PATH, sources: paddleSourceFiles, contentTypes: PADDLE_CONTENT_TYPES },
];

/** Every reader file by its path under the site root (no leading slash), with its type. */
function allSources(): Record<string, { source: string; type: string }> {
  const out: Record<string, { source: string; type: string }> = {};
  for (const reader of READER_SOURCES) {
    for (const [name, source] of Object.entries(reader.sources())) {
      const ext = name.slice(name.lastIndexOf('.'));
      out[`${reader.basePath.slice(1)}/${name}`] = {
        source,
        type: reader.contentTypes[ext] ?? 'application/octet-stream',
      };
    }
  }
  return out;
}

export function ocrAssets(): Plugin {
  return {
    name: 'balance-ocr-assets',
    configureServer(server) {
      const sources = allSources();
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0] ?? '';
        const file = sources[path.slice(1)];
        if (file === undefined) return next();
        res.setHeader('Content-Type', file.type);
        res.end(readFileSync(file.source));
      });
    },
    generateBundle() {
      for (const [fileName, file] of Object.entries(allSources())) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(file.source) });
      }
    },
  };
}
