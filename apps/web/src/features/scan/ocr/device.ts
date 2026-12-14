import type { OcrPage, ReceiptReadingOptions } from '@balance/core';
import { useEffect, useState } from 'react';
import {
  downloadFileSet,
  fileSetBytes,
  isFileSetCached,
  supportsSimd,
  type DownloadOptions,
  type ReaderDeps,
  type ReaderFileSet,
} from './assets';
import { OCR_BYTES_PER_MB } from './constants';

/*
 * The reader of this device (D33, 02 Architecture 13.1): PaddleOCR, loaded at first use so a page
 * that never scans costs no bundle bytes. Everything after the reading (layout, merge, draft) uses
 * only the `OcrPage` it gives. The picture never leaves the device. When the reader cannot run here
 * the scan says so, and the member enters the items by hand or uses the server reader.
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

export interface RecognizeOptions {
  signal: AbortSignal;
  /** The reader is starting (its files load). */
  onLoading?: () => void;
  /** The reader reads the picture. `share` is 0 to 1. */
  onReading?: (share: number) => void;
}

/** A started reader: it reads prepared pictures into pages of lines. */
export interface OcrEngine {
  /** Name of the reader, kept with each reading, such as `paddle`. */
  readonly id: string;
  /** How a photo is prepared for this reader (`prepareReceiptReadings` of core). */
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

/** The reader module: its files, and its engine for a device (null when it cannot run there). */
export interface ReaderModule {
  files(origin: string): ReaderFileSet;
  createEngine(facts: DeviceFacts): OcrEngine | null;
}

export interface DeviceReaderDeps extends ReaderDeps {
  /** Loads the reader module. Default: the PaddleOCR module. */
  load?: () => Promise<ReaderModule>;
  facts?: () => DeviceFacts;
}

export interface DeviceReader {
  /** The engine of this device, or null when the reader cannot run here. */
  engine(): Promise<OcrEngine | null>;
  /** True when the reader runs here and its files are on the device. */
  isCached(): Promise<boolean>;
  /** Gets the files of the reader. Throws `ReaderDownloadError`. */
  download(options: DownloadOptions): Promise<void>;
  /** Bytes of the first download. 0 until the reader has loaded. */
  bytes(): number;
  /** Ends the engine, if any, so its memory goes back. */
  terminate(): Promise<void>;
}

function deviceFacts(): DeviceFacts {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return {
    simd: supportsSimd(),
    ...(nav.hardwareConcurrency === undefined
      ? {}
      : { hardwareConcurrency: nav.hardwareConcurrency }),
    ...(nav.deviceMemory === undefined ? {} : { deviceMemory: nav.deviceMemory }),
  };
}

export function createDeviceReader(deps: DeviceReaderDeps = {}): DeviceReader {
  const loadModule = deps.load ?? (() => import('./paddle-engine').then((m) => m.paddleReader));
  const origin = () => deps.origin ?? location.origin;
  let loading: Promise<{ module: ReaderModule; engine: OcrEngine | null }> | null = null;
  let loaded: { module: ReaderModule; engine: OcrEngine | null } | null = null;

  const load = () => {
    loading ??= (async () => {
      const module = await loadModule();
      loaded = { module, engine: module.createEngine((deps.facts ?? deviceFacts)()) };
      return loaded;
    })();
    // A failed import may work on the next try (a network blip while the chunk loads).
    loading.catch(() => {
      loading = null;
    });
    return loading;
  };

  return {
    engine: async () => (await load()).engine,
    async isCached() {
      const { module, engine } = await load();
      return engine !== null && isFileSetCached(module.files(origin()), deps);
    },
    async download(options) {
      const { module } = await load();
      await downloadFileSet(module.files(origin()), options, deps);
    },
    bytes: () => (loaded === null ? 0 : fileSetBytes(loaded.module.files(origin()))),
    async terminate() {
      await loaded?.engine?.terminate();
    },
  };
}

/** The reader of the page. One engine, one worker at a time. */
export const deviceReader: DeviceReader = createDeviceReader();

/**
 * Is the reader on this device? `checking` until the cache has answered. `unsupported` when the
 * reader cannot run on this device.
 */
export type ReaderState = 'checking' | 'ready' | 'missing' | 'unsupported';

/** The first download of the reader in whole megabytes, for "about N MB". Known once loaded. */
export function readerDownloadMb(): number {
  return Math.round(deviceReader.bytes() / OCR_BYTES_PER_MB);
}

/** Loads the reader and reads Cache Storage once when the screen opens. */
export function useReaderState(): ReaderState {
  const [state, setState] = useState<ReaderState>('checking');
  useEffect(() => {
    let live = true;
    void (async () => {
      let next: ReaderState;
      try {
        if ((await deviceReader.engine()) === null) next = 'unsupported';
        else next = (await deviceReader.isCached()) ? 'ready' : 'missing';
      } catch {
        next = 'missing';
      }
      if (live) setState(next);
    })();
    return () => {
      live = false;
    };
  }, []);
  return state;
}
