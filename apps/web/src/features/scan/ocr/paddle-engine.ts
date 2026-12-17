import { PADDLE_READING, type OcrLine, type OcrPage } from '@balance/receipt-reader';
import { OcrError } from '../failure';
import type { ReaderFileSet } from './assets';
import { isRecord, isRequestId } from '../../../workers/owner-message';
import type { DeviceFacts, OcrEngine, ReaderModule, RecognizeOptions } from './device';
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
 * The PaddleOCR reader of the device: PP-OCRv4 mobile models in ONNX Runtime Web, run in a module
 * worker so the page stays responsive. Below: the messages between page and worker, the files,
 * and the engine.
 */

/** A run is stopped after this long (worker start and reading). */
const RUN_TIMEOUT_MS = 120_000;

/** The worker is ended after this long idle, so its memory goes back. */
const IDLE_TERMINATE_MS = 30_000;

type PaddleFile = keyof typeof PADDLE_FILES;

const PADDLE_KEYS = Object.keys(PADDLE_FILES) as PaddleFile[];

function byFile<T>(value: (key: PaddleFile) => T): Record<PaddleFile, T> {
  return Object.fromEntries(PADDLE_KEYS.map((key) => [key, value(key)])) as Record<PaddleFile, T>;
}

/**
 * The reader files: URLs of the app's own origin and their pins. The worker makes this itself
 * from the constants and its own origin. No message gives it a URL or a pin.
 */
export interface PaddleFiles {
  readonly urls: Readonly<Record<PaddleFile, string>>;
  /** Checked by the worker before it uses the bytes. */
  readonly sha256: Readonly<Record<PaddleFile, string>>;
  /** Read first, then the network of the same origin. */
  readonly cacheName: string;
}

export interface PaddleToWorker {
  readonly type: 'read';
  readonly id: number;
  /** The picture to read (PNG or any type the browser decodes). It stays in memory. */
  readonly image: Blob;
  /** Threads for ONNX Runtime: 1 unless the page is cross-origin isolated. */
  readonly threads: number;
  /** Longest side of the detector input. */
  readonly detLimit: number;
}

const isWhole = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

/** Whether a message has the shape of a read request. The worker drops any other message. */
export function isPaddleRead(data: unknown): data is PaddleToWorker {
  return (
    isRecord(data) &&
    data.type === 'read' &&
    isRequestId(data.id) &&
    data.image instanceof Blob &&
    isWhole(data.threads, 1, PADDLE_MAX_THREADS) &&
    isWhole(data.detLimit, 1, PADDLE_DET_LIMIT)
  );
}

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

export function paddleUrls(origin: string): Record<PaddleFile, string> {
  return byFile((key) => new URL(`${PADDLE_BASE_PATH}/${PADDLE_FILES[key].file}`, origin).href);
}

export function paddleFileSet(origin: string): ReaderFileSet {
  const urls = paddleUrls(origin);
  return {
    cacheName: PADDLE_CACHE_NAME,
    files: PADDLE_KEYS.map((key) => ({ url: urls[key], pin: PADDLE_FILES[key] })),
  };
}

/*
 * The engine: one worker at a time, made at the first picture, its runtime and model sessions kept
 * for the next photos, ended after a short idle time so its memory goes back. A cancel or a
 * timeout ends the worker at once. The worker reads the picture from memory.
 */

export interface PaddleWorkerLike {
  onmessage: ((event: MessageEvent<PaddleFromWorker>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: PaddleToWorker): void;
  terminate(): void;
}

/** Seams. Production defaults start the real worker. */
interface PaddleEngineDeps {
  makeWorker?: () => PaddleWorkerLike;
  threads?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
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

/** The reader files of an origin. The worker calls it with its own origin. */
export function paddleFiles(origin: string): PaddleFiles {
  return {
    urls: paddleUrls(origin),
    sha256: byFile((key) => PADDLE_FILES[key].sha256),
    cacheName: PADDLE_CACHE_NAME,
  };
}

/** Threads for this page. */
export function pageThreads(): number {
  return paddleThreads(
    typeof crossOriginIsolated === 'boolean' && crossOriginIsolated,
    typeof navigator === 'undefined' ? undefined : navigator.hardwareConcurrency,
  );
}

export function createPaddleEngine(deps: PaddleEngineDeps = {}): OcrEngine {
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));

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
        threads: (deps.threads ?? pageThreads)(),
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
          }, RUN_TIMEOUT_MS);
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
        else if (worker !== null) idle = setTimer(() => void terminate(), IDLE_TERMINATE_MS);
      }
    },
  };
}

/**
 * The detector side for a device, or null when it cannot run this reader: ONNX Runtime Web needs
 * WebAssembly SIMD. There is no plan below the low memory one (see paddle-constants.ts).
 */
export function paddleDetLimit(facts: DeviceFacts): number | null {
  if (!facts.simd) return null;
  const memory = facts.deviceMemory;
  return memory !== undefined && memory <= PADDLE_LOW_MEMORY_GB
    ? PADDLE_DET_LIMIT_LOW_MEMORY
    : PADDLE_DET_LIMIT;
}

export const paddleReader: ReaderModule = {
  files: paddleFileSet,
  createEngine(facts) {
    const detLimit = paddleDetLimit(facts);
    return detLimit === null ? null : createPaddleEngine({ detLimit });
  },
};
