import { SCAN_DEVICE_READER } from '../constants';
import {
  downloadFileSet,
  fileSetBytes,
  isFileSetCached,
  supportsSimd,
  type DownloadOptions,
  type ReaderDeps,
} from './assets';
import type { DeviceFacts, OcrEngine, OcrReader } from './engine';
import { OCR_READERS, type OcrReaderLoader } from './readers';

/*
 * The reader of this device (D33, 02 Architecture 13.1). The single place that picks the reader:
 * `SCAN_DEVICE_READER` from the registry in readers.ts, loaded at first use. When the reader cannot
 * run on this device (`createEngine` gives null) the scan says so, and the member enters the items
 * by hand or uses the server reader. There is no second reader. The screens and the scan runs use
 * this module, not a reader module.
 */

/** Seams of the device reader. Production defaults use this browser. */
export interface DeviceReaderDeps extends ReaderDeps {
  /** The registry. Default `OCR_READERS`. */
  readers?: Readonly<Record<string, OcrReaderLoader>>;
  /** The reader to use. Default `SCAN_DEVICE_READER`. */
  id?: string;
  facts?: () => DeviceFacts;
}

/** The reader of this device, once loaded. `engine` is null when it cannot run here. */
export interface LoadedReader {
  readonly reader: OcrReader;
  readonly engine: OcrEngine | null;
}

export interface DeviceReader {
  /** Loads the reader module and makes its engine for this device. Once per page. */
  load(): Promise<LoadedReader>;
  /** The engine of this device, or null when the reader cannot run here. */
  engine(): Promise<OcrEngine | null>;
  /** True when the reader runs here and its files are on the device. */
  isCached(): Promise<boolean>;
  /** Gets the files of the reader. Throws `ReaderDownloadError`. */
  download(options: DownloadOptions): Promise<void>;
  /** Bytes of the first download. 0 until `load` (or `isCached`) has answered. */
  bytes(): number;
  /** Ends the engine, if any, so its memory goes back. */
  terminate(): Promise<void>;
}

/** The facts of this browser (a missing one counts for nothing). */
export function deviceFacts(): DeviceFacts {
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
  const readers = deps.readers ?? OCR_READERS;
  const id = deps.id ?? SCAN_DEVICE_READER;
  const origin = () => deps.origin ?? location.origin;
  let loading: Promise<LoadedReader> | null = null;
  let loaded: LoadedReader | null = null;

  const load = (): Promise<LoadedReader> => {
    loading ??= (async () => {
      const loader = readers[id];
      if (loader === undefined) throw new Error(`No device reader named ${id}`);
      const reader = await loader();
      loaded = { reader, engine: reader.createEngine((deps.facts ?? deviceFacts)()) };
      return loaded;
    })();
    // A failed import may work on the next try (a network blip while the chunk loads).
    loading.catch(() => {
      loading = null;
    });
    return loading;
  };

  return {
    load,
    engine: async () => (await load()).engine,
    async isCached() {
      const { reader, engine } = await load();
      return engine !== null && isFileSetCached(reader.files(origin()), deps);
    },
    async download(options) {
      const { reader } = await load();
      await downloadFileSet(reader.files(origin()), options, deps);
    },
    bytes: () => (loaded === null ? 0 : fileSetBytes(loaded.reader.files(origin()))),
    async terminate() {
      await loaded?.engine?.terminate();
    },
  };
}

/** The reader of the page. One engine, one worker at a time. */
export const deviceReader: DeviceReader = createDeviceReader();

