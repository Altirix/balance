import {
  greyFromRgba,
  pictureFromGrey,
  readOcrBoxes,
  toOcrPage,
  type OcrModelSession,
  type OcrPicture,
} from '@balance/core';
import { OCR_MEMORY_ERROR } from './constants';
import type {
  PaddleErrorCode,
  PaddleFromWorker,
  PaddleSetup,
  PaddleToWorker,
} from './paddle-protocol';

/*
 * The inside of the PaddleOCR worker (D33), apart from the worker globals so a test can drive
 * it. One runtime and one pair of model sessions are made at the first picture and kept for the
 * next ones; the page ends the worker when it is idle, which lets all of it go. Each picture's
 * pixels, input tensors and output tensors are let go when its reading ends. Nothing here sends
 * a request but the reads of the reader files from the app's own origin (Cache Storage first).
 */

/** The part of ONNX Runtime Web that the worker uses. */
export interface OrtTensorLike {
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
export interface PaddleWorkerDeps {
  /** Loads ONNX Runtime from its same origin URL. */
  importRuntime?: (url: string) => Promise<OrtLike>;
  /** Bytes of a reader file: Cache Storage, else the same origin network. */
  readFile?: (url: string, cacheName: string) => Promise<ArrayBuffer>;
  /** The picture as grey pixels. */
  decode?: (image: Blob) => Promise<OcrPicture>;
  digest?: (bytes: ArrayBuffer) => Promise<string>;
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
      response = await fetch(url);
    } catch (error) {
      throw new PaddleLoadError(`network ${url}`, { cause: error });
    }
  }
  if (!response.ok) throw new PaddleLoadError(`status ${response.status} ${url}`);
  return response.arrayBuffer();
}

async function digestDefault(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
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
  if (OCR_MEMORY_ERROR.test(text)) return 'memory';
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
): { handle(message: PaddleToWorker): Promise<void> } {
  const importRuntime =
    deps.importRuntime ?? ((url: string) => import(/* @vite-ignore */ url) as Promise<OrtLike>);
  const readFile = deps.readFile ?? readFileDefault;
  const decode = deps.decode ?? decodeDefault;
  const digest = deps.digest ?? digestDefault;
  let started: Promise<Started> | null = null;

  const pinned = async (setup: PaddleSetup, key: keyof PaddleSetup['urls']) => {
    const bytes = await readFile(setup.urls[key], setup.cacheName);
    if ((await digest(bytes)) !== setup.sha256[key]) {
      throw new PaddleLoadError(`integrity ${setup.urls[key]}`);
    }
    return new Uint8Array(bytes);
  };

  async function start(setup: PaddleSetup): Promise<Started> {
    // The runtime file is checked before it runs: its bytes come from the cache, and the module
    // is then loaded from the same URL (the service worker or the HTTP cache answers it).
    await pinned(setup, 'runtime');
    const ort = await importRuntime(setup.urls.runtime);
    const [wasm, det, rec] = await Promise.all([
      pinned(setup, 'wasm'),
      pinned(setup, 'detector'),
      pinned(setup, 'recogniser'),
    ]);
    // The runtime gets its WebAssembly from here, so it makes no fetch of its own. The path is
    // set anyway: it is of the app's origin, never a CDN default. (No `mjs` path: this build
    // has its loader inside, and a path would make it import that file as the loader.)
    ort.env.wasm.wasmBinary = wasm;
    ort.env.wasm.wasmPaths = { wasm: setup.urls.wasm };
    ort.env.wasm.numThreads = Math.max(1, setup.threads);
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
      if (message.type !== 'read') return;
      const { id } = message;
      let state: Started;
      try {
        if (started === null) {
          post({ type: 'loading', id });
          started = start(message.setup);
        }
        state = await started;
      } catch (error) {
        // The next picture tries again from the start.
        started = null;
        post({
          type: 'error',
          id,
          code: paddleErrorCode(error, true),
          message: error instanceof Error ? error.message : String(error),
        });
        return;
      }
      const made: OrtTensorLike[] = [];
      try {
        let picture: OcrPicture | null = await decode(message.image);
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
          picture,
          { detLimit: message.detLimit },
          { onProgress: (share) => post({ type: 'progress', id, share }) },
        );
        picture = null;
        post({ type: 'done', id, lines: [...toOcrPage(boxes).lines] });
      } catch (error) {
        post({
          type: 'error',
          id,
          code: paddleErrorCode(error, false),
          message: error instanceof Error ? error.message : String(error),
        });
      } finally {
        for (const tensor of made) tensor.dispose();
      }
    },
  };
}
