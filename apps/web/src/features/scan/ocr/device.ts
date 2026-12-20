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

// The reader of this device: PaddleOCR, loaded at first use so a page that never scans costs no
// bundle bytes. Everything after the reading uses only the `OcrPage` it gives.

export { OcrError } from '../failure';

export interface RecognizeOptions {
  signal: AbortSignal;
  /** The reader is starting (its files load). */
  onLoading?: () => void;
  onReading?: (share: number) => void;
}

export interface OcrEngine {
  readonly id: string;
  readonly reading: ReceiptReadingOptions;
  /** Throws `OcrError`. An abort of `signal` throws `aborted` at once. */
  recognize(image: Blob, options: RecognizeOptions): Promise<OcrPage>;
  terminate(): Promise<void>;
  readonly alive: boolean;
}

export interface DeviceFacts {
  /** `navigator.deviceMemory`, in gigabytes. */
  deviceMemory?: number | undefined;
  simd: boolean;
}

export interface ReaderModule {
  files(origin: string): ReaderFileSet;
  createEngine(facts: DeviceFacts): OcrEngine | null;
}

interface DeviceReaderDeps extends ReaderDeps {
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
    engine: async (): Promise<OcrEngine | null> => (await load()).engine,
    async isCached(): Promise<boolean> {
      const { module, engine } = await load();
      return engine !== null && isFileSetCached(module.files(origin()), deps);
    },
    /** Throws `ReaderDownloadError`. */
    async download(options: DownloadOptions): Promise<void> {
      const { module } = await load();
      await downloadFileSet(module.files(origin()), options, deps);
    },
    bytes: (): number => (loaded === null ? 0 : fileSetBytes(loaded.module.files(origin()))),
    terminate(): void {
      loaded?.engine?.terminate().catch(() => undefined);
    },
  };
}

export const deviceReader: DeviceReader = createDeviceReader();

export type ReaderState = 'checking' | 'ready' | 'missing' | 'unsupported';

/** For "about N MB". Known once loaded. */
export function readerDownloadMb(): number {
  return Math.round(deviceReader.bytes() / 1_000_000);
}

async function checkReader(): Promise<ReaderState> {
  if ((await deviceReader.engine()) === null) return 'unsupported';
  return (await deviceReader.isCached()) ? 'ready' : 'missing';
}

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

export interface ReaderDownload {
  /** Null when no download runs. */
  share: number | null;
  done: boolean;
}

/**
 * Gets the reader's files as soon as the scan screen shows they are missing, so a photo is read
 * at once. Not under Data Saver. Leaving the screen stops it.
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

function saveData(): boolean {
  // Not in every browser, and not in the DOM types.
  const connection = 'connection' in navigator ? navigator.connection : undefined;
  return isRecord(connection) && connection.saveData === true;
}
