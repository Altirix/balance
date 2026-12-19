import {
  greyFromRgba,
  pictureFromGrey,
  readOcrBoxes,
  toOcrPage,
  type OcrModelSession,
  type OcrPicture,
} from '@balance/receipt-reader';
import { isRecord } from '../../../workers/owner-message';
import { sha256Hex } from './assets';
import {
  isPaddleRead,
  paddleFiles,
  type PaddleErrorCode,
  type PaddleFiles,
  type PaddleFromWorker,
} from './paddle-messages';

/*
 * The inside of the PaddleOCR worker, apart from the worker globals so a test can drive it. One runtime and one pair of model sessions are made at the first picture and kept for the
 * next ones; the page ends the worker when it is idle, which lets all of it go. Each picture's
 * pixels, input tensors and output tensors are let go when its reading ends. Nothing here sends
 * a request but the reads of the reader files from the app's own origin (Cache Storage first).
 */

/** Text of an engine error that means the device ran out of memory. */
const MEMORY_ERROR = /memory|oom|out of bounds|allocat|rangeerror/i;

/** The part of ONNX Runtime Web that the worker uses. */
interface OrtTensorLike {
  dispose(): void;
}
export interface OrtLike {
  readonly env: {
    readonly wasm: {
      wasmBinary?: ArrayBufferLike | Uint8Array;
      wasmPaths?: string | { wasm?: string | URL; mjs?: string | URL };
      numThreads?: number;
      proxy?: boolean;
    };
    logLevel?: string;
  };
  readonly InferenceSession: {
    create(model: Uint8Array, options?: Record<string, unknown>): Promise<OrtSessionLike>;
  };
  readonly Tensor: new (
    type: 'float32',
    data: Float32Array,
    dims: readonly number[],
  ) => OrtTensorLike;
}
export interface OrtSessionLike extends OcrModelSession {
  release(): Promise<void>;
}

/** Seams of the worker. The defaults are the worker globals. */
interface PaddleWorkerDeps {
  /** Loads ONNX Runtime from its same origin URL. */
  importRuntime?: (url: string) => Promise<OrtLike>;
  /** Bytes of a reader file: Cache Storage, else the same origin network. */
  readFile?: (url: string, cacheName: string) => Promise<ArrayBuffer>;
  /** The picture as grey pixels. */
  decode?: (image: Blob) => Promise<OcrPicture>;
  digest?: (bytes: ArrayBuffer) => Promise<string>;
  /** The reader files. By default the pinned files of the worker's own origin. */
  files?: PaddleFiles;
}

/** A reader file that would not load, or not the pinned bytes. */
export class PaddleLoadError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(`paddle load: ${message}`, options);
    this.name = 'PaddleLoadError';
  }
}

async function readFileDefault(url: string, cacheName: string): Promise<ArrayBuffer> {
  let response: Response | undefined;
  try {
    response = await (await caches.open(cacheName)).match(url);
  } catch {
    response = undefined;
  }
  if (response === undefined) {
    try {
      // eslint-disable-next-line no-restricted-globals -- reader model files from the same origin, not the server API
      response = await fetch(url);
    } catch (error) {
      throw new PaddleLoadError(`network ${url}`, { cause: error });
    }
  }
  if (!response.ok) throw new PaddleLoadError(`status ${response.status} ${url}`);
  return response.arrayBuffer();
}

/** Whether a value is an object or a class with the method `name`. */
const hasMethod = (value: unknown, name: string): boolean =>
  (typeof value === 'object' || typeof value === 'function') &&
  value !== null &&
  typeof Reflect.get(value, name) === 'function';

/** Whether a loaded module has the parts of ONNX Runtime that the worker uses. */
function isOrtLike(module: unknown): module is OrtLike {
  return (
    isRecord(module) &&
    isRecord(module.env) &&
    isRecord(module.env.wasm) &&
    hasMethod(module.InferenceSession, 'create') &&
    typeof module.Tensor === 'function'
  );
}

/** ONNX Runtime from its same origin URL (checked against its pin before this runs). */
async function importRuntimeDefault(url: string): Promise<OrtLike> {
  const runtime: unknown = await import(/* @vite-ignore */ url);
  if (!isOrtLike(runtime)) throw new PaddleLoadError(`runtime ${url}`);
  return runtime;
}

async function decodeDefault(image: Blob): Promise<OcrPicture> {
  const bitmap = await createImageBitmap(image);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx === null) throw new Error('no canvas');
    ctx.drawImage(bitmap, 0, 0);
    const pixels = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    // The pictures of the app are grey; a colour one is made grey the way core does it.
    return pictureFromGrey(greyFromRgba(pixels.data, pixels.width, pixels.height));
  } finally {
    bitmap.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** Error code of a thrown value: memory by its text, load for the files, else failed. */
export function paddleErrorCode(error: unknown, starting: boolean): PaddleErrorCode {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  if (MEMORY_ERROR.test(text)) return 'memory';
  if (error instanceof PaddleLoadError || starting) return 'load';
  return 'failed';
}

interface Started {
  ort: OrtLike;
  detector: OrtSessionLike;
  recogniser: OrtSessionLike;
}

/** The worker: give it each message, and it calls `post` with the answers. */
export function createPaddleWorker(
  post: (message: PaddleFromWorker) => void,
  deps: PaddleWorkerDeps = {},
): { handle(message: unknown): Promise<void> } {
  const importRuntime = deps.importRuntime ?? importRuntimeDefault;
  const readFile = deps.readFile ?? readFileDefault;
  const decode = deps.decode ?? decodeDefault;
  const digest = deps.digest ?? sha256Hex;
  // The URLs and pins never come from a message: a message can only pick the threads, the
  // detector size and the picture (claude/reviews/codeql-17-dec.md).
  const files = deps.files ?? paddleFiles(globalThis.location.origin);
  let started: Promise<Started> | null = null;

  const pinned = async (key: keyof PaddleFiles['urls']) => {
    const bytes = await readFile(files.urls[key], files.cacheName);
    if ((await digest(bytes)) !== files.sha256[key]) {
      throw new PaddleLoadError(`integrity ${files.urls[key]}`);
    }
    return new Uint8Array(bytes);
  };

  async function start(threads: number): Promise<Started> {
    // The runtime file is checked before it runs: its bytes come from the cache, and the module
    // is then loaded from the same URL (the service worker or the HTTP cache answers it).
    await pinned('runtime');
    const ort = await importRuntime(files.urls.runtime);
    const [wasm, det, rec] = await Promise.all([
      pinned('wasm'),
      pinned('detector'),
      pinned('recogniser'),
    ]);
    // The runtime gets its WebAssembly from here, so it makes no fetch of its own. The path is
    // set anyway: it is of the app's origin, never a CDN default. (No `mjs` path: this build
    // has its loader inside, and a path would make it import that file as the loader.)
    ort.env.wasm.wasmBinary = wasm;
    ort.env.wasm.wasmPaths = { wasm: files.urls.wasm };
    ort.env.wasm.numThreads = Math.max(1, threads);
    ort.env.wasm.proxy = false;
    ort.env.logLevel = 'error';
    const options = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
    const detector = await ort.InferenceSession.create(det, options);
    try {
      const recogniser = await ort.InferenceSession.create(rec, options);
      return { ort, detector, recogniser };
    } catch (error) {
      await detector.release().catch(() => undefined);
      throw error;
    }
  }

  return {
    async handle(message) {
      // Any other message is dropped unanswered: it has no id to answer.
      if (!isPaddleRead(message)) return;
      const { id } = message;
      const fail = (error: unknown, starting: boolean) =>
        post({
          type: 'error',
          id,
          code: paddleErrorCode(error, starting),
          message: error instanceof Error ? error.message : String(error),
        });
      let state: Started;
      try {
        if (started === null) {
          post({ type: 'loading', id });
          started = start(message.threads);
        }
        state = await started;
      } catch (error) {
        // The next picture tries again from the start.
        started = null;
        fail(error, true);
        return;
      }
      const made: OrtTensorLike[] = [];
      try {
        const boxes = await readOcrBoxes(
          {
            detector: state.detector,
            recogniser: state.recogniser,
            tensor: (data, dims) => {
              const tensor = new state.ort.Tensor('float32', data, dims);
              made.push(tensor);
              return tensor;
            },
          },
          await decode(message.image),
          { detLimit: message.detLimit },
          { onProgress: (share) => post({ type: 'progress', id, share }) },
        );
        post({ type: 'done', id, lines: [...toOcrPage(boxes).lines] });
      } catch (error) {
        fail(error, false);
      } finally {
        for (const tensor of made) tensor.dispose();
      }
    },
  };
}
