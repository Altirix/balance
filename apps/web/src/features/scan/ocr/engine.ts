import type { OcrLine, OcrPage } from '@balance/core';
import {
  OCR_ENGINE_MODE,
  OCR_IDLE_TERMINATE_MS,
  OCR_LANGUAGE,
  OCR_MEMORY_ERROR,
  OCR_PAGE_SEGMENTATION_MODE,
  OCR_PRESERVE_SPACES,
  OCR_RUN_TIMEOUT_MS,
  OCR_USER_DPI,
} from './constants';
import { readerUrls, type ReaderUrls } from './assets';

/*
 * The OCR engine wrapper (D33). It owns one worker at a time: made at the first run, kept for a
 * short idle time so a second photo is quick, then ended so its memory goes back. A cancel or a
 * timeout ends the worker at once. The image never leaves the page: the worker reads it from
 * memory and nothing in this file sends a request but the load of the reader files.
 */

/** Why a run stopped. */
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

/** The part of a Tesseract worker that this app uses. */
export interface TesseractWorkerLike {
  setParameters(params: Record<string, string>): Promise<unknown>;
  recognize(
    image: Blob,
    options: Record<string, never>,
    output: { blocks: boolean; text: boolean },
  ): Promise<{ data: { blocks: TesseractBlock[] | null } }>;
  terminate(): Promise<unknown>;
}

interface TesseractBlock {
  paragraphs: { lines: { text: string; confidence: number; bbox: Box }[] }[];
}
interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface TesseractLogMessage {
  status: string;
  progress: number;
}

/** The options that `createWorker` gets. No CDN: every path is of the app's origin. */
export interface CreateWorkerOptions {
  workerPath: string;
  corePath: string;
  langPath: string;
  workerBlobURL: false;
  cacheMethod: 'none';
  gzip: true;
  logger: (message: TesseractLogMessage) => void;
}

export type CreateWorker = (
  language: string,
  mode: number,
  options: CreateWorkerOptions,
) => Promise<TesseractWorkerLike>;

/** Seams. Production defaults load the real engine from the app's own origin. */
export interface EngineDeps {
  urls?: () => ReaderUrls;
  loadCreateWorker?: (urls: ReaderUrls) => Promise<CreateWorker>;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
  runTimeoutMs?: number;
  idleMs?: number;
}

async function loadRealCreateWorker(urls: ReaderUrls): Promise<CreateWorker> {
  // A plain dynamic import of a file of the app's origin. It is not in the main bundle.
  const mod = (await import(/* @vite-ignore */ urls.loader)) as {
    default: { createWorker: CreateWorker };
  };
  return mod.default.createWorker;
}

/** Lines of the engine result, in reading order, empty ones left out. */
export function linesOf(blocks: TesseractBlock[] | null): OcrLine[] {
  const lines: OcrLine[] = [];
  for (const block of blocks ?? []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        const text = line.text.trim();
        if (text === '') continue;
        lines.push({ text, confidence: line.confidence, bbox: { ...line.bbox } });
      }
    }
  }
  return lines;
}

export function classifyOcrError(error: unknown): OcrError {
  if (error instanceof OcrError) return error;
  const text = error instanceof Error ? error.message : String(error);
  return new OcrError(OCR_MEMORY_ERROR.test(text) ? 'memory' : 'failed', { cause: error });
}

export interface RecognizeOptions {
  signal: AbortSignal;
  /** The worker is being made (the reader files load). */
  onLoading?: () => void;
  /** The worker reads the image. `share` is 0 to 1. */
  onReading?: (share: number) => void;
}

/** Which reader an engine runs. It picks the picture preparation (`readingsFor`). */
export type OcrEngineKind = 'tesseract' | 'paddle';

export interface OcrEngine {
  /** The reader behind the engine now. Absent means Tesseract (test fakes). */
  readonly kind?: OcrEngineKind;
  recognize(image: Blob, options: RecognizeOptions): Promise<OcrPage>;
  /** Ends the worker now. Safe to call at any time. */
  terminate(): Promise<void>;
  /** True while a worker exists. */
  readonly alive: boolean;
}

export function createOcrEngine(deps: EngineDeps = {}): OcrEngine {
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
  const timeoutMs = deps.runTimeoutMs ?? OCR_RUN_TIMEOUT_MS;
  const idleMs = deps.idleMs ?? OCR_IDLE_TERMINATE_MS;

  let worker: TesseractWorkerLike | null = null;
  let progress: ((share: number) => void) | null = null;
  let idle: unknown = null;
  let busy = false;

  const stopIdle = () => {
    if (idle !== null) clearTimer(idle);
    idle = null;
  };
  const terminate = async () => {
    stopIdle();
    const w = worker;
    worker = null;
    progress = null;
    if (w !== null) {
      try {
        await w.terminate();
      } catch {
        // The worker is gone either way.
      }
    }
  };

  async function make(): Promise<TesseractWorkerLike> {
    const urls = (deps.urls ?? (() => readerUrls(location.origin)))();
    const create = await (deps.loadCreateWorker ?? loadRealCreateWorker)(urls);
    const made = await create(OCR_LANGUAGE, OCR_ENGINE_MODE, {
      workerPath: urls.worker,
      corePath: urls.core,
      langPath: urls.langPath,
      workerBlobURL: false,
      cacheMethod: 'none',
      gzip: true,
      logger: (m) => {
        if (m.status === 'recognizing text') progress?.(m.progress);
      },
    });
    try {
      await made.setParameters({
        tessedit_pageseg_mode: OCR_PAGE_SEGMENTATION_MODE,
        preserve_interword_spaces: OCR_PRESERVE_SPACES,
        user_defined_dpi: OCR_USER_DPI,
      });
    } catch (error) {
      await made.terminate().catch(() => undefined);
      throw error;
    }
    return made;
  }

  return {
    kind: 'tesseract',
    get alive() {
      return worker !== null;
    },
    terminate,
    async recognize(image, options) {
      if (busy) throw new OcrError('failed');
      if (options.signal.aborted) throw new OcrError('aborted');
      busy = true;
      stopIdle();
      let timer: unknown = null;
      let onAbort: (() => void) | null = null;
      try {
        const stopped = new Promise<never>((_, reject) => {
          timer = setTimer(() => {
            void terminate();
            reject(new OcrError('timeout'));
          }, timeoutMs);
          onAbort = () => {
            void terminate();
            reject(new OcrError('aborted'));
          };
          options.signal.addEventListener('abort', onAbort, { once: true });
        });
        // A late result of an ended run must not become an unhandled rejection.
        stopped.catch(() => undefined);
        const work = (async (): Promise<OcrPage> => {
          if (worker === null) {
            options.onLoading?.();
            try {
              worker = await make();
            } catch (error) {
              const code = classifyOcrError(error);
              throw code.code === 'memory' ? code : new OcrError('load', { cause: error });
            }
          }
          progress = options.onReading ?? null;
          options.onReading?.(0);
          try {
            const result = await worker.recognize(image, {}, { blocks: true, text: false });
            return { lines: linesOf(result.data.blocks) };
          } catch (error) {
            throw classifyOcrError(error);
          }
        })();
        work.catch(() => undefined);
        return await Promise.race([work, stopped]);
      } catch (error) {
        // A failed run leaves no half-made worker behind.
        if (!(
          error instanceof OcrError &&
          (error.code === 'aborted' || error.code === 'timeout')
        )) {
          await terminate();
        }
        throw classifyOcrError(error);
      } finally {
        if (timer !== null) clearTimer(timer);
        if (onAbort !== null) options.signal.removeEventListener('abort', onAbort);
        progress = null;
        busy = false;
        if (worker !== null) idle = setTimer(() => void terminate(), idleMs);
      }
    },
  };
}

/**
 * The Tesseract engine of the page. One worker for the whole app. The app reads through
 * `deviceEngine` of device.ts, which picks PaddleOCR or this one.
 */
export const tesseractEngine: OcrEngine = createOcrEngine();
