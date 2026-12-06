import type { OcrPage } from '@balance/core';
import { deviceFacts, readerPlan, type ReaderPlan } from '../readings';
import {
  downloadFileSet,
  fileSetBytes,
  isFileSetCached,
  paddleFileSet,
  supportsSimd,
  tesseractFileSet,
  type DownloadOptions,
  type ReaderDeps,
  type ReaderFileSet,
} from './assets';
import {
  OcrError,
  tesseractEngine,
  type OcrEngine,
  type OcrEngineKind,
  type RecognizeOptions,
} from './engine';
import { createPaddleEngine } from './paddle-engine';

/*
 * The reader of this device (D33, 02 Architecture 13). `readerPlan` picks PaddleOCR or Tesseract
 * once per page. PaddleOCR falls back to Tesseract for the rest of the page when it cannot start:
 * its files fail to download (or are not on the device while offline, when the Tesseract files
 * are), its worker or runtime will not load, or it runs out of memory. So scanning is never worse
 * than with Tesseract alone. The screens and the scan runs use this module, not an engine.
 */

/** Seams of the device reader. Production defaults use this browser. */
export interface DeviceReaderDeps extends ReaderDeps {
  plan?: () => ReaderPlan;
  paddle?: OcrEngine;
  tesseract?: OcrEngine;
  online?: () => boolean;
}

export interface DeviceReader {
  /** The engine to read with: the planned one, or Tesseract after a fallback. */
  readonly engine: OcrEngine;
  /** The reader in use now. */
  kind(): OcrEngineKind;
  /** The plan of this device (engine, readings, detector side). */
  plan(): ReaderPlan;
  /** True when the files of the reader in use are on the device (see the fallback above). */
  isCached(): Promise<boolean>;
  /** Gets the files of the reader in use, falling back to Tesseract when that fails. */
  download(options: DownloadOptions): Promise<void>;
  /** Bytes of the first download of the reader in use. */
  bytes(): number;
  /** Uses Tesseract from now on (for this page). */
  fallBack(): void;
}

/** True for the errors after which PaddleOCR is not tried again on this page. */
function cannotStart(error: unknown): boolean {
  return error instanceof OcrError && (error.code === 'load' || error.code === 'memory');
}

export function createDeviceReader(deps: DeviceReaderDeps = {}): DeviceReader {
  let planned: ReaderPlan | null = null;
  let fellBack = false;
  const plan = (): ReaderPlan => {
    planned ??= (deps.plan ?? (() => readerPlan({ ...deviceFacts(), simd: supportsSimd() })))();
    return planned;
  };
  const kind = (): OcrEngineKind => (fellBack ? 'tesseract' : plan().engine);
  const origin = () => deps.origin ?? location.origin;
  const setOf = (k: OcrEngineKind): ReaderFileSet =>
    k === 'paddle' ? paddleFileSet(origin()) : tesseractFileSet(origin(), deps.simd);
  const online = deps.online ?? (() => navigator.onLine);
  let paddle: OcrEngine | null = deps.paddle ?? null;
  const tesseract = deps.tesseract ?? tesseractEngine;
  const paddleEngine = (): OcrEngine => {
    paddle ??= createPaddleEngine({ detLimit: plan().detLimit });
    return paddle;
  };
  const fallBack = () => {
    if (fellBack) return;
    fellBack = true;
    void paddle?.terminate();
  };

  const engine: OcrEngine = {
    get kind() {
      return kind();
    },
    get alive() {
      return (paddle?.alive ?? false) || tesseract.alive;
    },
    async terminate() {
      await Promise.all([paddle?.terminate(), tesseract.terminate()]);
    },
    async recognize(image: Blob, options: RecognizeOptions): Promise<OcrPage> {
      if (kind() === 'paddle') {
        try {
          return await paddleEngine().recognize(image, options);
        } catch (error) {
          if (!cannotStart(error) || options.signal.aborted) throw error;
          // The same picture goes to Tesseract at once: the member sees one slower scan.
          fallBack();
        }
      }
      return tesseract.recognize(image, options);
    },
  };

  return {
    engine,
    kind,
    plan,
    fallBack,
    bytes: () => fileSetBytes(setOf(kind())),
    async isCached() {
      if (await isFileSetCached(setOf(kind()), deps)) return true;
      // Offline before PaddleOCR was ever had: Tesseract works if its files are here.
      if (kind() === 'paddle' && !online() && (await isFileSetCached(setOf('tesseract'), deps))) {
        fallBack();
        return true;
      }
      return false;
    },
    async download(options) {
      if (kind() !== 'paddle') return downloadFileSet(setOf('tesseract'), options, deps);
      try {
        await downloadFileSet(setOf('paddle'), options, deps);
      } catch (error) {
        if (options.signal?.aborted) throw error;
        fallBack();
        if (await isFileSetCached(setOf('tesseract'), deps)) return;
        options.onProgress?.(0);
        await downloadFileSet(setOf('tesseract'), options, deps);
      }
    },
  };
}

/** The reader of the page. */
export const deviceReader: DeviceReader = createDeviceReader();

/** The engine of the page: PaddleOCR or Tesseract (see above). One worker at a time. */
export const deviceEngine: OcrEngine = deviceReader.engine;
