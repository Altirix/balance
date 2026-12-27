import { createHash } from 'node:crypto';
import { act } from '@testing-library/react';
import type {
  ScanDraft,
  ScanJobCreatedResponse,
  ScanJobResponse,
  ScanOcrLines,
  ScanStatusResponse,
  ScanWarning,
} from '@balance/schema';
import { vi } from 'vitest';
import type { OcrLine, OcrPage } from '@balance/receipt-reader';
import { ApiError } from '../src/api/client';
import type { PreparedImage } from '../src/features/attachments/image';
import { SCAN_POLL_INTERVAL_MS } from '../src/features/scan/constants';
import type { ScanLimits } from '../src/features/scan/run';
import { type OcrEngine, type ReaderModule } from '../src/features/scan/ocr/device';
import { OcrError } from '../src/features/scan/failure';
/** A valid 22 character job ID. */
const JOB_ID = 'AAAAAAAAAAAAAAAAAAAAAA';

/*
 * The edges of a receipt scan, faked for screen tests. Everything between them is the real app:
 * the scan session, the runs, the reader's layout and joins, the review and the form.
 *
 * - The scan server: `api/scan` (status, start, read). Mock it with `scanApi`.
 * - The OCR engine of the device: the PaddleOCR module. Mock `ocr/paddle-engine` with
 *   `paddleModule`. The engine answers each picture with the next page of `deviceOcr`.
 * - The browser's picture tools: `createImageBitmap`, the canvas, and Cache Storage for the
 *   reader files (`installBrowserPictures`).
 * - The image pipeline (`prepareImage`, a canvas in the browser): mock it with `fakePrepare`.
 *
 * Every receipt, shop and amount is made up.
 */

// ---------------------------------------------------------------------------------------------
// The scan server

/** Limits of a server that sends the photos to an external LLM and takes up to four photos. */
export const HOSTED: ScanLimits = {
  enabled: true,
  max_image_bytes: 2_097_152,
  max_image_side: 4096,
  scans_per_group_per_day: 20,
  provider: 'anthropic',
  max_photos: 4,
  max_total_image_bytes: 8_000_000,
};

/** Limits of a server that reads one photo itself. */
export const ONE_PHOTO: ScanLimits = {
  enabled: true,
  max_image_bytes: 2_097_152,
  max_image_side: 4096,
  scans_per_group_per_day: 20,
};

/** One scan as the server got it. */
interface ServerScan {
  /** The photos in the request, in order, each as the text of the picked file. */
  photos: string[];
  /** The OCR lines of the device reading that went with them, or null. */
  ocr: ScanOcrLines | null;
}

type Answer =
  | { kind: 'job'; job: ScanJobResponse }
  /** The start request is refused (a quota, a busy server, no answer). */
  | { kind: 'refuse'; error: ApiError }
  /** The job stays running until the app gives up or cancels. */
  | { kind: 'hold' };

/** A gate that a fake waits at while it is closed. */
class Gate {
  private opened: Promise<void> = Promise.resolve();
  private release: () => void = () => undefined;

  close(): void {
    this.opened = new Promise((resolve) => {
      this.release = resolve;
    });
  }

  open(): void {
    this.release();
    this.opened = Promise.resolve();
  }

  pass(): Promise<void> {
    return this.opened;
  }
}

/**
 * A scan server in memory. Queue what it answers with `reads`, `fails`, `refuses` or `holds`
 * before the photo is picked; it answers each new scan with the next one in the queue.
 */
class FakeScanServer {
  status: ScanStatusResponse | Error = ONE_PHOTO;
  /** Every scan the server got, in order. */
  readonly received: ServerScan[] = [];
  /** Times the app asked for the status. */
  statusReads = 0;
  /** While closed, a sent scan waits before the server takes it (the upload is on its way). */
  readonly upload = new Gate();
  /** What the LLM calls each printed name; one it does not know is left out. */
  readonly itemNames = new Map<string, string>();
  /** The LLM gives no answer for names. */
  namesFail = false;
  /** Every list of names the server got. */
  readonly namesAsked: (readonly string[])[] = [];
  private queue: Answer[] = [];
  private jobs = new Map<string, Answer>();
  /** Answers queued and not given yet. */
  private unanswered = 0;

  reset(status: ScanStatusResponse | Error = ONE_PHOTO): void {
    this.status = status;
    this.received.length = 0;
    this.itemNames.clear();
    this.namesFail = false;
    this.namesAsked.length = 0;
    this.statusReads = 0;
    this.queue = [];
    this.jobs.clear();
    this.unanswered = 0;
    this.upload.open();
  }

  /** The next scan reads this draft. `itemLines`: OCR line numbers per item, as a server that read the lines gives. */
  reads(draft: ScanDraft, warnings: ScanWarning[] = [], itemLines?: number[][]): void {
    const job: ScanJobResponse = {
      job_id: JOB_ID,
      status: 'done',
      draft,
      warnings,
      ...(itemLines === undefined ? {} : { item_lines: itemLines }),
    };
    this.push({ kind: 'job', job });
  }

  /** The next scan ends as a failed job with this reason. */
  fails(reason: Extract<ScanJobResponse, { status: 'failed' }>['reason']): void {
    this.push({
      kind: 'job',
      job: { job_id: JOB_ID, status: 'failed', reason } as ScanJobResponse,
    });
  }

  /** The next scan is refused when it is sent. */
  refuses(error: ApiError): void {
    this.push({ kind: 'refuse', error });
  }

  /** The next scan never ends on its own. */
  holds(): void {
    this.queue.push({ kind: 'hold' });
  }

  /** Every job held with `holds` ends now as a reading of this draft. */
  release(draft: ScanDraft, warnings: ScanWarning[] = []): void {
    for (const [id, answer] of this.jobs) {
      if (answer.kind !== 'hold') continue;
      this.jobs.set(id, { kind: 'job', job: { job_id: id, status: 'done', draft, warnings } });
      this.unanswered += 1;
    }
  }

  /** True while an answer queued with `reads` or `fails` has not reached the app. */
  get waiting(): boolean {
    return this.unanswered > 0;
  }

  private push(answer: Answer): void {
    this.queue.push(answer);
    this.unanswered += 1;
  }

  readonly api = {
    getScanStatus: (): Promise<ScanStatusResponse> => {
      this.statusReads += 1;
      return this.status instanceof Error
        ? Promise.reject(this.status)
        : Promise.resolve(this.status);
    },
    askItemNames: (_groupId: string, _auth: unknown, names: readonly string[]) => {
      this.namesAsked.push(names);
      return this.namesFail
        ? Promise.reject(new ApiError('http', 503, 'scan_busy'))
        : Promise.resolve(names.map((name) => this.itemNames.get(name) ?? null));
    },
    startScan: async (
      _groupId: string,
      _auth: unknown,
      upload: unknown,
      signal?: AbortSignal,
      ocr: ScanOcrLines | null = null,
    ): Promise<ScanJobCreatedResponse> => {
      await this.upload.pass();
      if (signal?.aborted === true) throw new DOMException('Aborted', 'AbortError');
      const uploads = (Array.isArray(upload) ? upload : [upload]) as { blob: Blob }[];
      const photos = await Promise.all(uploads.map(async (u) => fromPrepared(await u.blob.text())));
      this.received.push({ photos, ocr });
      const answer = this.queue.shift() ?? { kind: 'hold' };
      if (answer.kind === 'refuse') {
        this.unanswered -= 1;
        throw answer.error;
      }
      const id = `${String(this.received.length).padStart(2, '0')}${JOB_ID.slice(2)}`;
      this.jobs.set(id, answer);
      return { job_id: id, status: 'queued' };
    },
    readScanJob: async (
      _groupId: string,
      _auth: unknown,
      jobId: string,
      signal?: AbortSignal,
    ): Promise<ScanJobResponse> => {
      if (signal?.aborted === true) throw new DOMException('Aborted', 'AbortError');
      const answer = this.jobs.get(jobId);
      // A finished job answers once (the server deletes it on the first read).
      if (answer === undefined) throw new ApiError('http', 404, 'not_found');
      if (answer.kind !== 'job') return { job_id: jobId, status: 'running' } as ScanJobResponse;
      this.jobs.delete(jobId);
      this.unanswered -= 1;
      return { ...answer.job, job_id: jobId } as ScanJobResponse;
    },
  };
}

export const scanServer = new FakeScanServer();

/** The module `api/scan` answered by `scanServer`. */
export const scanApi = {
  getScanStatus: () => scanServer.api.getScanStatus(),
  askItemNames: (...args: Parameters<FakeScanServer['api']['askItemNames']>) =>
    scanServer.api.askItemNames(...args),
  startScan: (...args: Parameters<FakeScanServer['api']['startScan']>) =>
    scanServer.api.startScan(...args),
  readScanJob: (...args: Parameters<FakeScanServer['api']['readScanJob']>) =>
    scanServer.api.readScanJob(...args),
};

/**
 * The app reads a job every `SCAN_POLL_INTERVAL_MS`. Screen tests fake `setTimeout` (with time
 * still moving) so that wait can pass at once: call this in `beforeEach`.
 */
export function useScanClock(): void {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout'],
    shouldAdvanceTime: true,
    advanceTimeDelta: 1,
  });
}

/** Lets the app's waits between two reads of a job pass until the server has given its answers. */
export async function serverAnswers(): Promise<void> {
  await vi.waitUntil(
    async () => {
      await act(() => vi.advanceTimersByTimeAsync(SCAN_POLL_INTERVAL_MS));
      return !scanServer.waiting;
    },
    { timeout: 4000, interval: 10 },
  );
}

// ---------------------------------------------------------------------------------------------
// The OCR engine of the device

/** A page of text lines, one under another, as the engine reads a straight receipt. */
export function receiptPage(...texts: string[]): OcrPage {
  const lines: OcrLine[] = texts.map((text, i) => ({
    text,
    confidence: 95,
    bbox: { x0: 20, y0: 20 + i * 40, x1: 380, y1: 50 + i * 40 },
  }));
  return { lines, width: 400, height: 40 * texts.length + 40 };
}

/** The tea room receipt: Tea ×2 5.00, Cake 2.00, VAT 1.40, total 8.40. It adds up. */
export const TEA_ROOM: OcrPage = receiptPage(
  'Tea',
  '2 @ 2.50 5.00',
  'Cake 2.00',
  'Subtotal 7.00',
  'VAT 1.40',
  'Total 8.40',
);

type Reading = OcrPage | { fail: OcrError['code'] } | 'hold';

/** A reader file of the fake engine: its bytes, size and pin. */
const READER_BYTES = 3_000_000;
const READER_FILE = new Uint8Array(READER_BYTES);
const READER_URL = '/ocr/test-model.onnx';
const READER_CACHE = 'balance-ocr-test';
const READER_SHA = createHash('sha256').update(READER_FILE).digest('hex');

/**
 * The engine of the device. Each picture it gets is answered with the next reading of the queue;
 * with none left it reads no line. `hold` reads until the run is cancelled.
 */
class FakeDeviceOcr {
  private queue: Reading[] = [];
  /** Pictures the engine was given. */
  pictures = 0;
  terminated = 0;
  private readonly reading = new Gate();
  private pauseAt = 0;

  reset(): void {
    this.queue = [];
    this.pictures = 0;
    this.terminated = 0;
    this.goOn();
  }

  /** The engine stops at picture `n` (from 1), half read, until `goOn`. */
  waitAtPicture(n: number): void {
    this.pauseAt = n;
    this.reading.close();
  }

  goOn(): void {
    this.pauseAt = 0;
    this.reading.open();
  }

  /** The next pictures read as these pages, in order. */
  reads(...pages: OcrPage[]): void {
    this.queue.push(...pages);
  }

  /** The next picture fails in the engine with this error. */
  fails(code: OcrError['code']): void {
    this.queue.push({ fail: code });
  }

  /** The next picture is read until the run is cancelled. */
  holds(): void {
    this.queue.push('hold');
  }

  readonly engine: OcrEngine = {
    id: 'paddle',
    alive: false,
    recognize: async (_image, options) => {
      this.pictures += 1;
      if (this.pictures === this.pauseAt) {
        options.onReading?.(0.5);
        await this.reading.pass();
      }
      const next = this.queue.shift() ?? { lines: [] };
      if (next === 'hold') {
        return new Promise((_resolve, reject) => {
          const stop = () => reject(new OcrError('aborted'));
          if (options.signal.aborted) stop();
          options.signal.addEventListener('abort', stop, { once: true });
        });
      }
      if ('fail' in next) return Promise.reject(new OcrError(next.fail));
      options.onReading?.(1);
      return Promise.resolve(next);
    },
    terminate: () => {
      this.terminated += 1;
      return Promise.resolve();
    },
  };
}

export const deviceOcr = new FakeDeviceOcr();

/** The reader module the app loads at its first scan, with the fake engine. */
export const paddleModule: { paddleReader: ReaderModule } = {
  paddleReader: {
    files: (origin) => ({
      cacheName: READER_CACHE,
      files: [
        {
          url: `${origin}${READER_URL}`,
          pin: { bytes: READER_BYTES, sha256: READER_SHA } as never,
        },
      ],
    }),
    createEngine: () => deviceOcr.engine,
  },
};

// ---------------------------------------------------------------------------------------------
// The browser's picture tools and Cache Storage

/** Cache Storage in memory. `readerOnDevice` puts the reader files in it. */
class MemoryCaches {
  private stores = new Map<string, Map<string, Response>>();

  clear(): void {
    this.stores.clear();
  }

  /** The reader files are on the device (downloaded before). */
  readerOnDevice(): void {
    const store = new Map<string, Response>();
    store.set(`${location.origin}${READER_URL}`, new Response(READER_FILE));
    this.stores.set(READER_CACHE, store);
  }

  readonly storage = {
    open: (name: string) => {
      const store = this.stores.get(name) ?? new Map<string, Response>();
      this.stores.set(name, store);
      return Promise.resolve({
        match: (url: string) => Promise.resolve(store.get(url)?.clone()),
        put: (url: string, response: Response) => {
          store.set(url, response);
          return Promise.resolve();
        },
      });
    },
    keys: () => Promise.resolve([...this.stores.keys()]),
    delete: (name: string) => Promise.resolve(this.stores.delete(name)),
  };
}

export const browserCaches = new MemoryCaches();

/**
 * Serves the reader file on `fetch`. `stallAt`: the share of the bytes sent before the body
 * waits, so a test can see the download on its way; `finish` sends the rest.
 */
export function serveReaderFiles(stallAt: number | null = null): { finish: () => void } {
  const waiting: (() => void)[] = [];
  const handler = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (!String(input).endsWith(READER_URL)) return Promise.reject(new TypeError('offline'));
    if (stallAt === null) return Promise.resolve(new Response(READER_FILE));
    const sent = Math.round(READER_BYTES * stallAt);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        let aborted = false;
        controller.enqueue(READER_FILE.slice(0, sent));
        waiting.push(() => {
          // A download stopped on the way (the scan screen left) gets no more bytes.
          if (aborted) return;
          controller.enqueue(READER_FILE.slice(sent));
          controller.close();
        });
        init?.signal?.addEventListener('abort', () => {
          aborted = true;
          controller.error(new DOMException('Aborted', 'AbortError'));
        });
      },
    });
    return Promise.resolve(new Response(body));
  };
  vi.stubGlobal('fetch', vi.fn(handler));
  return { finish: () => waiting.splice(0).forEach((send) => send()) };
}

/** Size of every decoded picture: small, so the real preparation steps take no time. */
const PICTURE_SIDE = 4;

/**
 * A photo of paper on a dark table, with rows of print: big enough for the real preparation to
 * find the paper and straighten it (about 0.2 s a photo), so only tests of the receipt pictures
 * ask for it.
 */
const PAPER = { width: 300, height: 500, margin: 30 };
let paperPhotos = false;

/** From now on, each photo decodes to paper on a table (until `installBrowserPictures`). */
export function photosShowPaper(): void {
  paperPhotos = true;
}

function paperPixels(): Uint8ClampedArray {
  const { width, height, margin } = PAPER;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const paper = x >= margin && x < width - margin && y >= margin && y < height - margin;
      const print = paper && y % 12 < 3 && x > margin + 10 && x < width / 2;
      const v = !paper ? 60 : print ? 30 : 235;
      data.fill(v, (y * width + x) * 4, (y * width + x) * 4 + 3);
      data[(y * width + x) * 4 + 3] = 255;
    }
  }
  return data;
}

/** A picture drawn on a canvas: the rows of its source that were drawn, and its height. */
export interface CanvasDraw {
  top: number;
  rows: number;
  height: number;
}

/** What the app drew from a picture onto a canvas, in order (a crop draws part of its rows). */
export const canvasDraws: CanvasDraw[] = [];

/** A 2D context that keeps what is drawn from a picture and reads back white pixels. */
function fakeContext(): CanvasRenderingContext2D {
  const imageData = (width: number, height: number) => ({
    width,
    height,
    data: new Uint8ClampedArray(width * height * 4).fill(255),
    colorSpace: 'srgb',
  });
  const known: Record<string, unknown> = {
    getImageData: (_x: number, _y: number, w: number, h: number) =>
      paperPhotos && w === PAPER.width && h === PAPER.height
        ? { ...imageData(0, 0), width: w, height: h, data: paperPixels() }
        : imageData(w, h),
    createImageData: (w: number, h: number) => imageData(w, h),
    measureText: (text: string) => ({ width: text.length * 6 }),
    drawImage: (source: { height: number }, ...rest: number[]) => {
      // drawImage(source, dx, dy, ...) draws all of it; with 8 numbers the source rows are cut.
      const [, sy = 0, , sh = source.height] = rest.length === 8 ? rest : [];
      canvasDraws.push({ top: sy, rows: sh, height: source.height });
    },
  };
  return new Proxy(known, {
    get: (target, key: string) => (key in target ? target[key] : () => undefined),
    set: () => true,
  }) as unknown as CanvasRenderingContext2D;
}

/**
 * Stands in for the picture tools jsdom lacks (decode, canvas, PNG) and for Cache Storage, with
 * the reader files on the device. Undo with `vi.unstubAllGlobals()` and `vi.restoreAllMocks()`.
 */
export function installBrowserPictures(): void {
  canvasDraws.length = 0;
  paperPhotos = false;
  browserCaches.clear();
  browserCaches.readerOnDevice();
  vi.stubGlobal('caches', browserCaches.storage);
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(() =>
      Promise.resolve({
        ...(paperPhotos ? PAPER : { width: PICTURE_SIDE, height: PICTURE_SIDE }),
        close: () => undefined,
      }),
    ),
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => fakeContext() as never,
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function toBlob(callback) {
    callback(new Blob(['png'], { type: 'image/png' }));
  });
}

// ---------------------------------------------------------------------------------------------
// The image pipeline

const WEBP = 'RIFF....WEBP ';

/** The picked file's text, from a picture the fake pipeline made. */
const fromPrepared = (text: string) =>
  text.startsWith(WEBP) ? (text.slice(WEBP.length).split('\n')[0] ?? '') : text;

/** While closed, the image pipeline waits before it gives a picture (the photos are prepared). */
export const imagePipeline = new Gate();

/**
 * The image pipeline: a WebP that carries the text of the picked file, with no metadata. It has
 * one byte for each pixel of its longest side, so a smaller side makes a smaller file.
 */
export async function fakePrepare(
  file: Blob,
  options: { maxSide: number } = { maxSide: 1600 },
): Promise<PreparedImage> {
  await imagePipeline.pass();
  const text = `${WEBP}${await file.text()}\n${'.'.repeat(options.maxSide)}`;
  const bytes = new TextEncoder().encode(text);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return {
    blob: new Blob([bytes], { type: 'image/webp' }),
    width: 800,
    height: 1200,
    bytes: bytes.length,
    mime: 'image/webp',
    sha256,
  };
}
