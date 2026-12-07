import { PADDLE_READING, type OcrPage } from '@balance/core';
import type { ReaderFileSet } from './assets';
import { OCR_IDLE_TERMINATE_MS, OCR_RUN_TIMEOUT_MS } from './constants';
import { OcrError, type OcrEngine, type RecognizeOptions } from './engine';
import {
  PADDLE_BASE_PATH,
  PADDLE_CACHE_NAME,
  PADDLE_DET_LIMIT,
  PADDLE_FILES,
  PADDLE_MAX_THREADS,
} from './paddle-constants';
import type {
  PaddleFromWorker,
  PaddleSetup,
  PaddleToWorker,
  PaddleUrls,
} from './paddle-protocol';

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
 * The PaddleOCR engine of the page (D33), with the work in a module worker so the page stays
 * responsive. One worker at a time: made at the first
 * picture, its runtime and model sessions kept for the next photos, ended after a short idle time
 * so its memory goes back. A cancel or a timeout ends the worker at once. The picture never
 * leaves the device: the worker reads it from memory.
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
