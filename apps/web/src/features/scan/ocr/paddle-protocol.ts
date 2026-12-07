import type { OcrLine } from '@balance/core';

/*
 * Messages between the page and the PaddleOCR worker (D33). The page sends a picture; the worker
 * answers with progress and the lines. A cancel ends the worker (no message).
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

export interface PaddleReadRequest {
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
