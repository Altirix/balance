import { describe, expect, it, vi } from 'vitest';
import {
  createOcrEngine,
  linesOf,
  OcrError,
  type CreateWorker,
  type CreateWorkerOptions,
  type TesseractWorkerLike,
} from '../src/features/scan/ocr/engine';
import { readerUrls } from '../src/features/scan/ocr/assets';
import { OCR_PAGE_SEGMENTATION_MODE } from '../src/features/scan/ocr/constants';

const ORIGIN = 'https://balance.example';
const urls = () => readerUrls(ORIGIN, true);

const BLOCKS = [
  {
    paragraphs: [
      {
        lines: [
          { text: 'Tea  2.50\n', confidence: 91, bbox: { x0: 1, y0: 2, x1: 3, y1: 4 } },
          { text: '  \n', confidence: 10, bbox: { x0: 0, y0: 0, x1: 0, y1: 0 } },
        ],
      },
    ],
  },
];

interface Fake {
  worker: TesseractWorkerLike;
  create: ReturnType<typeof vi.fn>;
  terminate: ReturnType<typeof vi.fn>;
  options: () => CreateWorkerOptions;
  finish: (value?: unknown) => void;
  fail: (error: Error) => void;
}

/** A fake Tesseract worker. `recognize` waits until the test finishes or fails it. */
function fake(): Fake {
  let options: CreateWorkerOptions | undefined;
  let finish: (value: unknown) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  const terminate = vi.fn(() => Promise.resolve());
  const worker: TesseractWorkerLike = {
    setParameters: vi.fn(() => Promise.resolve()),
    recognize: vi.fn(
      () =>
        new Promise((resolve, reject) => {
          finish = () => resolve({ data: { blocks: BLOCKS } });
          fail = reject;
        }),
    ) as unknown as TesseractWorkerLike['recognize'],
    terminate,
  };
  const create = vi.fn((_lang: string, _mode: number, o: CreateWorkerOptions) => {
    options = o;
    return Promise.resolve(worker);
  });
  return {
    worker,
    create,
    terminate,
    options: () => options as CreateWorkerOptions,
    finish: (v) => finish(v),
    fail: (e) => fail(e),
  };
}

function engineWith(f: Fake, extra: Parameters<typeof createOcrEngine>[0] = {}) {
  return createOcrEngine({
    urls,
    loadCreateWorker: () => Promise.resolve(f.create as unknown as CreateWorker),
    ...extra,
  });
}

const image = new Blob(['x'], { type: 'image/png' });
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('linesOf', () => {
  it('flattens blocks, trims text, drops empty lines, copies the box', () => {
    expect(linesOf(BLOCKS)).toEqual([
      { text: 'Tea  2.50', confidence: 91, bbox: { x0: 1, y0: 2, x1: 3, y1: 4 } },
    ]);
    expect(linesOf(null)).toEqual([]);
  });
});

describe('the engine wrapper', () => {
  it('makes the worker with paths of the app origin only, no blob worker, no cache', async () => {
    const f = fake();
    const engine = engineWith(f);
    const run = engine.recognize(image, { signal: new AbortController().signal });
    await tick();
    f.finish();
    const page = await run;
    expect(page.lines).toHaveLength(1);
    const o = f.options();
    expect(o.workerBlobURL).toBe(false);
    expect(o.cacheMethod).toBe('none');
    for (const path of [o.workerPath, o.corePath, o.langPath]) {
      expect(new URL(path).origin).toBe(ORIGIN);
      expect(path).toContain('/ocr/');
    }
    expect(o.corePath).toMatch(/\.wasm\.js$/);
    expect(f.create).toHaveBeenCalledWith('eng', 1, expect.any(Object));
    expect(f.worker.setParameters).toHaveBeenCalledWith(
      expect.objectContaining({ tessedit_pageseg_mode: OCR_PAGE_SEGMENTATION_MODE }),
    );
  });

  it('reports loading, then reading with the progress of the engine', async () => {
    const f = fake();
    const engine = engineWith(f);
    const events: string[] = [];
    const run = engine.recognize(image, {
      signal: new AbortController().signal,
      onLoading: () => events.push('loading'),
      onReading: (share) => events.push(`reading ${share}`),
    });
    await tick();
    f.options().logger({ status: 'recognizing text', progress: 0.5 });
    f.options().logger({ status: 'loading something', progress: 0.9 });
    f.finish();
    await run;
    expect(events).toEqual(['loading', 'reading 0', 'reading 0.5']);
  });

  it('keeps the worker for a second run, then ends it after the idle time', async () => {
    const f = fake();
    let idle: (() => void) | undefined;
    const engine = engineWith(f, {
      setTimer: (fn, ms) => {
        if (ms === 5_000) idle = fn;
        return ms;
      },
      clearTimer: () => undefined,
      idleMs: 5_000,
    });
    const first = engine.recognize(image, { signal: new AbortController().signal });
    await tick();
    f.finish();
    await first;
    expect(engine.alive).toBe(true);
    const second = engine.recognize(image, { signal: new AbortController().signal });
    await tick();
    f.finish();
    await second;
    expect(f.create).toHaveBeenCalledTimes(1);
    expect(f.terminate).not.toHaveBeenCalled();
    idle?.();
    await tick();
    expect(f.terminate).toHaveBeenCalledTimes(1);
    expect(engine.alive).toBe(false);
  });

  it('a cancel ends the worker at once', async () => {
    const f = fake();
    const engine = engineWith(f);
    const controller = new AbortController();
    const run = engine.recognize(image, { signal: controller.signal });
    await tick();
    controller.abort();
    await expect(run).rejects.toMatchObject({ code: 'aborted' });
    expect(f.terminate).toHaveBeenCalledTimes(1);
    expect(engine.alive).toBe(false);
  });

  it('refuses to start when the signal is already aborted', async () => {
    const f = fake();
    const engine = engineWith(f);
    const controller = new AbortController();
    controller.abort();
    await expect(engine.recognize(image, { signal: controller.signal })).rejects.toBeInstanceOf(
      OcrError,
    );
    expect(f.create).not.toHaveBeenCalled();
  });

  it('a run that takes too long is stopped and the worker ends', async () => {
    const f = fake();
    let expire: (() => void) | undefined;
    const engine = engineWith(f, {
      runTimeoutMs: 1234,
      setTimer: (fn, ms) => {
        if (ms === 1234) expire = fn;
        return ms;
      },
      clearTimer: () => undefined,
    });
    const run = engine.recognize(image, { signal: new AbortController().signal });
    await tick();
    expire?.();
    await expect(run).rejects.toMatchObject({ code: 'timeout' });
    expect(f.terminate).toHaveBeenCalledTimes(1);
  });

  it('names an out of memory error, and ends the worker', async () => {
    const f = fake();
    const engine = engineWith(f);
    const run = engine.recognize(image, { signal: new AbortController().signal });
    await tick();
    f.fail(new Error('Aborted(OOM)'));
    await expect(run).rejects.toMatchObject({ code: 'memory' });
    expect(f.terminate).toHaveBeenCalledTimes(1);
  });

  it('a worker that cannot be made is a load error', async () => {
    const engine = createOcrEngine({
      urls,
      loadCreateWorker: () => Promise.reject(new Error('Failed to fetch')),
    });
    await expect(
      engine.recognize(image, { signal: new AbortController().signal }),
    ).rejects.toMatchObject({ code: 'load' });
    expect(engine.alive).toBe(false);
  });

  it('terminate is safe with no worker', async () => {
    await expect(createOcrEngine({ urls }).terminate()).resolves.toBeUndefined();
  });
});
