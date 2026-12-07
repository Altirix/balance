import type { OcrPage, ReceiptReadingOptions } from '@balance/core';
import type { ReaderFileSet } from './assets';
import { OCR_MEMORY_ERROR } from './constants';

/*
 * The interface of a device reader (D33, 02 Architecture 13.1). A reader is one module that
 * exports an `OcrReader`, listed once in `readers.ts`. Everything after the reading (layout,
 * merge, draft) uses only the `OcrPage` it gives, never the reader that made it. The picture never
 * leaves the device: a reader reads it from memory and makes no request but the load of its own
 * files from the app's origin.
 */

/** Why a reading stopped. `load` and `memory` mean the reader cannot run on this device now. */
export type OcrErrorCode = 'aborted' | 'timeout' | 'memory' | 'load' | 'failed';

export class OcrError extends Error {
  constructor(
    readonly code: OcrErrorCode,
    options?: ErrorOptions,
  ) {
    super(`ocr: ${code}`, options);
    this.name = 'OcrError';
  }
}

/** An error of a reader as an `OcrError`: a text that names memory becomes `memory`. */
export function classifyOcrError(error: unknown): OcrError {
  if (error instanceof OcrError) return error;
  const text = error instanceof Error ? error.message : String(error);
  return new OcrError(OCR_MEMORY_ERROR.test(text) ? 'memory' : 'failed', { cause: error });
}

export interface RecognizeOptions {
  signal: AbortSignal;
  /** The reader is starting (its files load). */
  onLoading?: () => void;
  /** The reader reads the picture. `share` is 0 to 1. */
  onReading?: (share: number) => void;
}

/** A started reader: it reads prepared pictures into pages of lines. */
export interface OcrEngine {
  /** Id of the reader in `readers.ts`, such as `paddle`. */
  readonly id: string;
  /**
   * How a photo is prepared for this reader (`prepareReceiptReadings` of core): the paper made
   * straight, then the options of this reader.
   */
  readonly reading: ReceiptReadingOptions;
  /**
   * Reads one prepared picture (a PNG) into lines, each with its box and a confidence from 0 to
   * 100. Throws `OcrError`. An abort of `signal` throws `aborted` at once.
   */
  recognize(image: Blob, options: RecognizeOptions): Promise<OcrPage>;
  /** Ends the reader now and gives its memory back. Safe to call at any time. */
  terminate(): Promise<void>;
  /** True while the reader holds a worker. */
  readonly alive: boolean;
}

/** What a reader may know of the device. A missing fact counts for nothing. */
export interface DeviceFacts {
  hardwareConcurrency?: number;
  /** `navigator.deviceMemory`, in gigabytes. */
  deviceMemory?: number;
  /** True when the device runs WebAssembly SIMD. */
  simd: boolean;
}

/** A device reader module: one file, one line in `readers.ts`. */
export interface OcrReader {
  /** The id in `readers.ts`. */
  readonly id: string;
  /** The files of the reader: their URLs on the app's origin, their pins, and their cache. */
  files(origin: string): ReaderFileSet;
  /**
   * The engine for this device, or null when the reader cannot run here. Then the scan says that
   * the receipt cannot be read on this device. There is no second reader.
   */
  createEngine(facts: DeviceFacts): OcrEngine | null;
}
