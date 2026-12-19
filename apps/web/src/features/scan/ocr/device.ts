import type { OcrPage, ReceiptReadingOptions } from '@balance/receipt-reader';
import { useEffect, useState } from 'react';
import { isRecord } from '../../../workers/owner-message';
import {
  downloadFileSet,
  fileSetBytes,
  isFileSetCached,
  supportsSimd,
  type DownloadOptions,
  type ReaderDeps,
  type ReaderFileSet,
} from './assets';

/*
 * The reader of this device: PaddleOCR, loaded at first use so a page that never scans costs no
 * bundle bytes. Everything after the reading uses only the `OcrPage` it gives. The picture never
 * leaves the device.
 */

export { OcrError } from '../failure';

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
  /** `navigator.deviceMemory`, in gigabytes. */
  deviceMemory?: number | undefined;
  /** True when the device runs WebAssembly SIMD. */
  simd: boolean;
}

/** The reader module: its files, and its engine for a device (null when it cannot run there). */
export interface ReaderModule {
  files(origin: string): ReaderFileSet;
  createEngine(facts: DeviceFacts): OcrEngine | null;
}

interface DeviceReaderDeps extends ReaderDeps {
  /** Loads the reader module. Default: the PaddleOCR module. */
  load?: () => Promise<ReaderModule>;
  facts?: () => DeviceFacts;
}

function deviceFacts(): DeviceFacts {
  // Not in every browser, and not in the DOM types.
  const memory = 'deviceMemory' in navigator ? navigator.deviceMemory : undefined;
  return { simd: supportsSimd(), deviceMemory: typeof memory === 'number' ? memory : undefined };
}

export type DeviceReader = ReturnType<typeof createDeviceReader>;

export function createDeviceReader(deps: DeviceReaderDeps = {}) {
  const loadModule = deps.load ?? (() => import('./paddle-engine').then((m) => m.paddleReader));
  const origin = () => deps.origin ?? location.origin;
  type Loaded = { module: ReaderModule; engine: OcrEngine | null };
  let loading: Promise<Loaded> | null = null;
  let loaded: Loaded | null = null;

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
    /** The engine of this device, or null when the reader cannot run here. */
    engine: async (): Promise<OcrEngine | null> => (await load()).engine,
    /** True when the reader runs here and its files are on the device. */
    async isCached(): Promise<boolean> {
      const { module, engine } = await load();
      return engine !== null && isFileSetCached(module.files(origin()), deps);
    },
    /** Gets the files of the reader. Throws `ReaderDownloadError`. */
    async download(options: DownloadOptions): Promise<void> {
      const { module } = await load();
      await downloadFileSet(module.files(origin()), options, deps);
    },
    /** Bytes of the first download. 0 until the reader has loaded. */
    bytes: (): number => (loaded === null ? 0 : fileSetBytes(loaded.module.files(origin()))),
    /** Ends the engine, if any, so its memory goes back. */
    terminate(): void {
      loaded?.engine?.terminate().catch(() => undefined);
    },
  };
}

/** One engine, one worker at a time. */
export const deviceReader: DeviceReader = createDeviceReader();

/**
 * Is the reader on this device? `checking` until the cache has answered. `unsupported` when the
 * reader cannot run on this device.
 */
export type ReaderState = 'checking' | 'ready' | 'missing' | 'unsupported';

/** The first download of the reader in whole megabytes, for "about N MB". Known once loaded. */
export function readerDownloadMb(): number {
  return Math.round(deviceReader.bytes() / 1_000_000);
}

/** Whether the reader runs here, and whether its files are in Cache Storage. */
async function checkReader(): Promise<ReaderState> {
  if ((await deviceReader.engine()) === null) return 'unsupported';
  return (await deviceReader.isCached()) ? 'ready' : 'missing';
}

/** Loads the reader and reads Cache Storage once when the screen opens. */
export function useReaderState(): ReaderState {
  const [state, setState] = useState<ReaderState>('checking');
  useEffect(() => {
    let live = true;
    const show = (next: ReaderState) => {
      if (live) setState(next);
    };
    checkReader().then(show, () => show('missing'));
    return () => {
      live = false;
    };
  }, []);
  return state;
}

/** The reader's first download while the scan screen is open: its share, or that it is done. */
export interface ReaderDownload {
  /** From 0 to 1 while the files come; null when no download runs. */
  share: number | null;
  /** The files are on the device now. */
  done: boolean;
}

/**
 * Gets the reader's files as soon as the scan screen shows that they are missing (board
 * ScanReceipt: "Reader 13 of 21 MB" under the ways to scan), so a photo is read at once. Only
 * when `wanted` (online, reading on this device, and the browser does not ask to save data).
 * Leaving the screen stops it; the scan then gets what is still missing itself.
 */
export function useReaderDownload(state: ReaderState, wanted: boolean): ReaderDownload {
  const [share, setShare] = useState<number | null>(null);
  const [done, setDone] = useState(false);
  const start = state === 'missing' && wanted && !saveData();
  useEffect(() => {
    if (!start) return undefined;
    const stop = new AbortController();
    setShare(0);
    deviceReader
      .download({ signal: stop.signal, onProgress: setShare })
      .then(() => {
        if (!stop.signal.aborted) setDone(true);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!stop.signal.aborted) setShare(null);
      });
    return () => {
      stop.abort();
    };
  }, [start]);
  return { share, done };
}

/** The browser's Data Saver: then the reader waits for the first photo. */
function saveData(): boolean {
  // Not in every browser, and not in the DOM types.
  const connection = 'connection' in navigator ? navigator.connection : undefined;
  return isRecord(connection) && connection.saveData === true;
}
