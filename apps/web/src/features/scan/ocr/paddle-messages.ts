/*
 * The messages between the page and the PaddleOCR worker, and the reader files the worker uses.
 * The worker imports this module, so it holds no more than the worker needs: the engine and
 * the reader library stay out of the worker bundle.
 */
import type { OcrLine } from '@balance/receipt-reader';
import { isRecord, isRequestId } from '../../../workers/owner-message';
import {
  PADDLE_BASE_PATH,
  PADDLE_CACHE_NAME,
  PADDLE_DET_LIMIT,
  PADDLE_FILES,
  PADDLE_MAX_THREADS,
} from './paddle-constants';

export type PaddleFile = keyof typeof PADDLE_FILES;

const isPaddleFile = (key: string): key is PaddleFile => Object.hasOwn(PADDLE_FILES, key);

export const PADDLE_KEYS: readonly PaddleFile[] = Object.keys(PADDLE_FILES).filter(isPaddleFile);

function byFile<T>(value: (key: PaddleFile) => T): Record<PaddleFile, T> {
  return {
    runtime: value('runtime'),
    wasm: value('wasm'),
    detector: value('detector'),
    recogniser: value('recogniser'),
  };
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

/** The reader files of an origin. The worker calls it with its own origin. */
export function paddleFiles(origin: string): PaddleFiles {
  return {
    urls: paddleUrls(origin),
    sha256: byFile((key) => PADDLE_FILES[key].sha256),
    cacheName: PADDLE_CACHE_NAME,
  };
}
