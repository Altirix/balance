import { PADDLE_READING, type OcrLine, type OcrPage } from '@balance/core';
import type { ReaderFileSet } from './assets';
import { OCR_IDLE_TERMINATE_MS, OCR_RUN_TIMEOUT_MS } from './constants';
import {
  OcrError,
  type DeviceFacts,
  type OcrEngine,
  type ReaderModule,
  type RecognizeOptions,
} from './device';
import {
  PADDLE_BASE_PATH,
  PADDLE_CACHE_NAME,
  PADDLE_DET_LIMIT,
  PADDLE_DET_LIMIT_LOW_MEMORY,
  PADDLE_FILES,
  PADDLE_LOW_MEMORY_GB,
  PADDLE_MAX_THREADS,
} from './paddle-constants';

/*
 * The PaddleOCR reader of the device (D33): PP-OCRv4 mobile models in ONNX Runtime Web, run in a
 * module worker so the page stays responsive. Below: the messages between page and worker, the
 * files, and the engine.
 */

/** URLs of the PaddleOCR reader files, on the page origin. */
export interface PaddleUrls {
  runtime: string;
  wasm: string;
  detector: string;
  recogniser: string;
}

/** What the worker needs to start: the file URLs (same origin), their pins, and its threads. */
export interface PaddleSetup {
  readonly urls: PaddleUrls;
  /** SHA-256 of each file, checked by the worker before it uses the bytes. */
  readonly sha256: { readonly [K in keyof PaddleUrls]: string };
  /** Cache Storage name of the files (read first, then the network of the same origin). */
  readonly cacheName: string;
  /** ONNX Runtime threads: 1 unless the page is cross-origin isolated. */
  readonly threads: number;
}

interface PaddleReadRequest {
  readonly type: 'read';
  readonly id: number;
  /** The picture to read (PNG or any type the browser decodes). It stays in memory. */
  readonly image: Blob;
  readonly setup: PaddleSetup;
  /** Longest side of the detector input. */
  readonly detLimit: number;
}

export type PaddleToWorker = PaddleReadRequest;

/** Why the worker failed: the files or the runtime would not start, memory, or anything else. */
export type PaddleErrorCode = 'load' | 'memory' | 'failed';

export type PaddleFromWorker =
  | { readonly type: 'loading'; readonly id: number }
  | { readonly type: 'progress'; readonly id: number; readonly share: number }
  | { readonly type: 'done'; readonly id: number; readonly lines: OcrLine[] }
  | {
      readonly type: 'error';
      readonly id: number;
      readonly code: PaddleErrorCode;
      readonly message: string;
    };

export function paddleUrls(origin: string): PaddleUrls {
  const at = (file: string): string => new URL(`${PADDLE_BASE_PATH}/${file}`, origin).href;
  return {
    runtime: at(PADDLE_FILES.runtime.file),
    wasm: at(PADDLE_FILES.wasm.file),
    detector: at(PADDLE_FILES.detector.file),
    recogniser: at(PADDLE_FILES.recogniser.file),
  };
}

/** The PaddleOCR file set. */
export function paddleFileSet(origin: string): ReaderFileSet {
  const urls = paddleUrls(origin);
  return {
    cacheName: PADDLE_CACHE_NAME,
    files: [
      { url: urls.runtime, pin: PADDLE_FILES.runtime },
      { url: urls.wasm, pin: PADDLE_FILES.wasm },
      { url: urls.detector, pin: PADDLE_FILES.detector },
      { url: urls.recogniser, pin: PADDLE_FILES.recogniser },
    ],
  };
}

/*
 * The engine: one worker at a time, made at the first picture, its runtime and model sessions kept
 * for the next photos, ended after a short idle time so its memory goes back. A cancel or a
 * timeout ends the worker at once. The worker reads the picture from memory.
 */

/** The part of a Worker that the engine uses. */
export interface PaddleWorkerLike {
  onmessage: ((event: MessageEvent<PaddleFromWorker>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: PaddleToWorker): void;
  terminate(): void;
}

/** Seams. Production defaults start the real worker. */
export interface PaddleEngineDeps {
  makeWorker?: () => PaddleWorkerLike;
  setup?: () => PaddleSetup;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
  runTimeoutMs?: number;
  idleMs?: number;
  /** Longest side of the detector input. Default `PADDLE_DET_LIMIT`. */
  detLimit?: number;
}

function makeRealWorker(): PaddleWorkerLike {
  return new Worker(new URL('./paddle.worker.ts', import.meta.url), {
    type: 'module',
    name: 'paddle-ocr',
  }) as unknown as PaddleWorkerLike;
}

/** Threads for ONNX Runtime: several only where the page may share memory with workers. */
export function paddleThreads(isolated: boolean, cores: number | undefined): number {
  if (!isolated) return 1;
  return Math.max(1, Math.min(PADDLE_MAX_THREADS, cores ?? 1));
}

/** The worker setup of this page. */
export function paddleSetup(origin: string = location.origin): PaddleSetup {
  return {
    urls: paddleUrls(origin),
    sha256: {
      runtime: PADDLE_FILES.runtime.sha256,
      wasm: PADDLE_FILES.wasm.sha256,
      detector: PADDLE_FILES.detector.sha256,
      recogniser: PADDLE_FILES.recogniser.sha256,
    },
    cacheName: PADDLE_CACHE_NAME,
    threads: paddleThreads(
      typeof crossOriginIsolated === 'boolean' && crossOriginIsolated,
      typeof navigator === 'undefined' ? undefined : navigator.hardwareConcurrency,
    ),
  };
}

export function createPaddleEngine(deps: PaddleEngineDeps = {}): OcrEngine {
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
  const timeoutMs = deps.runTimeoutMs ?? OCR_RUN_TIMEOUT_MS;
  const idleMs = deps.idleMs ?? OCR_IDLE_TERMINATE_MS;

  let worker: PaddleWorkerLike | null = null;
  let idle: unknown = null;
  let busy = false;
  let nextId = 1;

  const stopIdle = () => {
    if (idle !== null) clearTimer(idle);
    idle = null;
  };
  const terminate = () => {
    stopIdle();
    const w = worker;
    worker = null;
    if (w !== null) {
      w.onmessage = null;
      w.onerror = null;
      try {
        w.terminate();
      } catch {
        // The worker is gone either way.
      }
    }
    return Promise.resolve();
  };

  function read(w: PaddleWorkerLike, image: Blob, options: RecognizeOptions): Promise<OcrPage> {
    const id = nextId;
    nextId += 1;
    return new Promise<OcrPage>((resolve, reject) => {
      w.onmessage = (event) => {
        const m = event.data;
        if (m.id !== id) return;
        if (m.type === 'loading') return;
        if (m.type === 'progress') options.onReading?.(m.share);
        else if (m.type === 'done') resolve({ lines: m.lines });
        else reject(new OcrError(m.code, { cause: new Error(m.message) }));
      };
      // A worker that cannot start at all (its script, or a crash) is a load failure.
      w.onerror = (event) => {
        event.preventDefault?.();
        reject(new OcrError('load', { cause: new Error(event.message) }));
      };
      w.postMessage({
        type: 'read',
        id,
        image,
        setup: (deps.setup ?? paddleSetup)(),
        detLimit: deps.detLimit ?? PADDLE_DET_LIMIT,
      });
    });
  }

  return {
    id: 'paddle',
    // The straightened grey with no threshold: the threshold broke the print at the paper's edge,
    // and this model was trained on grey photos (tests/eval/results/ocr-bakeoff.md).
    reading: PADDLE_READING,
    get alive() {
      return worker !== null;
    },
    terminate,
    async recognize(image, options) {
      if (busy) throw new OcrError('failed');
      if (options.signal.aborted) throw new OcrError('aborted');
      busy = true;
      stopIdle();
      let timer: unknown = null;
      let onAbort: (() => void) | null = null;
      let failed = false;
      try {
        const stopped = new Promise<never>((_, reject) => {
          timer = setTimer(() => {
            void terminate();
            reject(new OcrError('timeout'));
          }, timeoutMs);
          onAbort = () => {
            void terminate();
            reject(new OcrError('aborted'));
          };
          options.signal.addEventListener('abort', onAbort, { once: true });
        });
        stopped.catch(() => undefined);
        let w = worker;
        if (w === null) {
          // A new worker loads the runtime and the models first: the progress starts after.
          options.onLoading?.();
          try {
            w = (deps.makeWorker ?? makeRealWorker)();
          } catch (error) {
            throw new OcrError('load', { cause: error });
          }
          worker = w;
        } else {
          options.onReading?.(0);
        }
        const work = read(w, image, options);
        work.catch(() => undefined);
        return await Promise.race([work, stopped]);
      } catch (error) {
        failed = true;
        throw error instanceof OcrError ? error : new OcrError('failed', { cause: error });
      } finally {
        if (timer !== null) clearTimer(timer);
        if (onAbort !== null) options.signal.removeEventListener('abort', onAbort);
        busy = false;
        // A failed run leaves no half-made worker behind; a good one waits for the next photo.
        if (failed) await terminate();
        else if (worker !== null) idle = setTimer(() => void terminate(), idleMs);
      }
    },
  };
}

/**
 * The detector side for a device, or null when it cannot run this reader. ONNX Runtime Web needs
 * WebAssembly SIMD. A device with `PADDLE_LOW_MEMORY_GB` or less reads a smaller picture. There is
 * no plan below it: such a device gets no reading on the device (see paddle-constants.ts).
 */
export function paddleDetLimit(facts: DeviceFacts): number | null {
  if (!facts.simd) return null;
  const memory = facts.deviceMemory;
  return memory !== undefined && memory <= PADDLE_LOW_MEMORY_GB
    ? PADDLE_DET_LIMIT_LOW_MEMORY
    : PADDLE_DET_LIMIT;
}

/** The reader module that `deviceReader` loads. */
export const paddleReader: ReaderModule = {
  files: paddleFileSet,
  createEngine(facts) {
    const detLimit = paddleDetLimit(facts);
    return detLimit === null ? null : createPaddleEngine({ detLimit });
  },
};
