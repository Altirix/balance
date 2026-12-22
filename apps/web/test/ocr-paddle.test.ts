// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { EN_CHARSET } from '@balance/receipt-reader';
import { OcrError } from '../src/features/scan/failure';
import {
  createPaddleEngine,
  paddleThreads,
  type PaddleFromWorker,
  type PaddleToWorker,
  type PaddleWorkerLike,
} from '../src/features/scan/ocr/paddle-engine';
import {
  isPaddleRead,
  paddleFiles,
  type PaddleFiles,
} from '../src/features/scan/ocr/paddle-messages';
import {
  createPaddleWorker,
  paddleErrorCode,
  PaddleLoadError,
  type OrtLike,
  type OrtSessionLike,
} from '../src/features/scan/ocr/paddle-worker-core';
import { PADDLE_BASE_PATH, PADDLE_FILES } from '../src/features/scan/ocr/paddle-constants';

const ORIGIN = 'https://balance.example';
const image = new Blob(['x'], { type: 'image/png' });
const tick = () => new Promise((r) => setTimeout(r, 0));

/** A fake worker that the test answers by hand. */
function fakeWorker() {
  const sent: PaddleToWorker[] = [];
  const terminate = vi.fn();
  const worker: PaddleWorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage: (m) => sent.push(m),
    terminate,
  };
  const answer = (m: PaddleFromWorker) =>
    worker.onmessage?.({ data: m } as MessageEvent<PaddleFromWorker>);
  return { worker, sent, terminate, answer };
}

/** Timers the test runs by hand. */
function timers() {
  const live = new Map<number, () => void>();
  let next = 1;
  return {
    live,
    setTimer: (fn: () => void) => {
      live.set(next, fn);
      return next++;
    },
    clearTimer: (id: unknown) => live.delete(id as number),
    fire: (id: number) => {
      const fn = live.get(id);
      live.delete(id);
      fn?.();
    },
  };
}

const threads = () => 1;

describe('the PaddleOCR engine of the page', () => {
  it('starts one worker, reports loading and progress, and keeps it for the next photo', async () => {
    const f = fakeWorker();
    const makeWorker = vi.fn(() => f.worker);
    const t = timers();
    const engine = createPaddleEngine({ makeWorker, threads, ...t, detLimit: 1280 });
    expect(engine.id).toBe('paddle');
    const stages: string[] = [];
    const run = engine.recognize(image, {
      signal: new AbortController().signal,
      onLoading: () => stages.push('loading'),
      onReading: (s) => stages.push(`reading ${s}`),
    });
    await tick();
    const request = f.sent[0];
    expect(request).toEqual({ type: 'read', id: request?.id, image, threads: 1, detLimit: 1280 });
    expect(isPaddleRead(request)).toBe(true);
    const id = request?.id ?? 0;
    f.answer({ type: 'loading', id });
    f.answer({ type: 'progress', id, share: 0.5 });
    f.answer({ type: 'progress', id: id + 99, share: 0.9 }); // another run's message: ignored
    f.answer({ type: 'done', id, lines: [{ text: 'TEA 2.50', confidence: 90, bbox: null }] });
    expect((await run).lines[0]?.text).toBe('TEA 2.50');
    expect(stages).toEqual(['loading', 'reading 0.5']);
    expect(engine.alive).toBe(true);

    // A second photo uses the same worker.
    const second = engine.recognize(image, { signal: new AbortController().signal });
    await tick();
    f.answer({ type: 'done', id: f.sent[1]?.id ?? 0, lines: [] });
    await second;
    expect(makeWorker).toHaveBeenCalledTimes(1);

    // After the idle time the worker ends, so its memory goes back.
    const idle = [...t.live.keys()].at(-1) as number;
    t.fire(idle);
    expect(f.terminate).toHaveBeenCalled();
    expect(engine.alive).toBe(false);
  });

  it('a cancel ends the worker at once', async () => {
    const f = fakeWorker();
    const engine = createPaddleEngine({ makeWorker: () => f.worker, threads, ...timers() });
    const controller = new AbortController();
    const run = engine.recognize(image, { signal: controller.signal });
    await tick();
    controller.abort();
    await expect(run).rejects.toMatchObject({ code: 'aborted' });
    expect(f.terminate).toHaveBeenCalled();
    expect(engine.alive).toBe(false);
  });

  it('a timeout ends the worker', async () => {
    const f = fakeWorker();
    const t = timers();
    const engine = createPaddleEngine({ makeWorker: () => f.worker, threads, ...t });
    const run = engine.recognize(image, { signal: new AbortController().signal });
    await tick();
    t.fire([...t.live.keys()][0] as number);
    await expect(run).rejects.toMatchObject({ code: 'timeout' });
    expect(f.terminate).toHaveBeenCalled();
  });

  it('passes the worker error codes on, and a worker that will not start is a load failure', async () => {
    for (const code of ['load', 'memory', 'failed'] as const) {
      const f = fakeWorker();
      const engine = createPaddleEngine({ makeWorker: () => f.worker, threads, ...timers() });
      const run = engine.recognize(image, { signal: new AbortController().signal });
      await tick();
      f.answer({ type: 'error', id: f.sent[0]?.id ?? 0, code, message: 'x' });
      await expect(run).rejects.toMatchObject({ code });
      expect(f.terminate).toHaveBeenCalled();
    }
    const f = fakeWorker();
    const engine = createPaddleEngine({ makeWorker: () => f.worker, threads, ...timers() });
    const run = engine.recognize(image, { signal: new AbortController().signal });
    await tick();
    f.worker.onerror?.({ message: 'script', preventDefault: () => undefined } as ErrorEvent);
    await expect(run).rejects.toBeInstanceOf(OcrError);
    await expect(run).rejects.toMatchObject({ code: 'load' });
  });

  it('runs one thread unless the page is cross-origin isolated', () => {
    expect(paddleThreads(false, 8)).toBe(1);
    expect(paddleThreads(true, 8)).toBe(4);
    expect(paddleThreads(true, 2)).toBe(2);
    expect(paddleThreads(true, undefined)).toBe(1);
  });

  it('builds the reader files of one origin only, with their pins', () => {
    const files = paddleFiles(ORIGIN);
    for (const url of Object.values(files.urls)) {
      expect(url.startsWith(`${ORIGIN}${PADDLE_BASE_PATH}/`)).toBe(true);
    }
    expect(files.sha256.wasm).toBe(PADDLE_FILES.wasm.sha256);
  });
});

/** A fake ONNX Runtime: a detector with one text region, a recogniser that reads "A1". */
function fakeOrt() {
  const disposed: string[] = [];
  const created: Uint8Array[] = [];
  let released = 0;
  const session = (name: 'det' | 'rec'): OrtSessionLike => ({
    inputNames: ['x'],
    outputNames: ['y'],
    release: () => {
      released += 1;
      return Promise.resolve();
    },
    run: (feeds) => {
      const dims = (feeds.x as { dims: number[] }).dims;
      if (name === 'det') {
        const [, , h, w] = dims as [number, number, number, number];
        const map = new Float32Array(w * h);
        for (let y = 10; y < 20; y += 1) for (let x = 8; x < 56; x += 1) map[y * w + x] = 0.9;
        return Promise.resolve({
          y: { dims: [1, 1, h, w], data: map, dispose: () => disposed.push('det-out') },
        });
      }
      const n = dims[0] as number;
      const classes = EN_CHARSET.length + 1;
      const probs = new Float32Array(n * 4 * classes);
      for (let k = 0; k < n; k += 1) {
        probs[k * 4 * classes + 18] = 0.9;
        probs[k * 4 * classes + classes] = 0.9;
        probs[k * 4 * classes + 2 * classes + 2] = 0.9;
        probs[k * 4 * classes + 3 * classes] = 0.9;
      }
      return Promise.resolve({
        y: { dims: [n, 4, classes], data: probs, dispose: () => disposed.push('rec-out') },
      });
    },
  });
  const ort: OrtLike = {
    env: { wasm: {} },
    InferenceSession: {
      create: (model) => {
        created.push(model);
        return Promise.resolve(session(created.length === 1 ? 'det' : 'rec'));
      },
    },
    Tensor: class {
      constructor(
        readonly type: string,
        readonly data: Float32Array,
        readonly dims: readonly number[],
      ) {}
      dispose() {
        disposed.push('input');
      }
    },
  };
  return { ort, disposed, created, released: () => released };
}

const bytesFor = {
  runtime: 'r',
  wasm: 'w',
  detector: 'd',
  recogniser: 'c',
};

function workerFiles(): PaddleFiles {
  const urls = { runtime: 'u/r', wasm: 'u/w', detector: 'u/d', recogniser: 'u/c' };
  return { urls, sha256: { ...bytesFor }, cacheName: 'c' };
}

describe('the PaddleOCR worker', () => {
  const picture = { width: 64, height: 32, channels: 1 as const, data: new Uint8Array(64 * 32) };

  function start(fake = fakeOrt(), tamper?: string) {
    const posted: PaddleFromWorker[] = [];
    const imported: string[] = [];
    const worker = createPaddleWorker((m) => posted.push(m), {
      files: workerFiles(),
      importRuntime: (url) => {
        imported.push(url);
        return Promise.resolve(fake.ort);
      },
      // Each file's bytes are one letter; its "hash" is the letter (or a wrong one).
      readFile: (url) =>
        Promise.resolve(new TextEncoder().encode(url.slice(2)).buffer as ArrayBuffer),
      digest: (bytes) => {
        const text = new TextDecoder().decode(bytes);
        return Promise.resolve(text === tamper ? 'bad' : text);
      },
      decode: () => Promise.resolve(picture),
    });
    return { worker, posted, imported, fake };
  }
  const read = (id: number): PaddleToWorker => ({
    type: 'read',
    id,
    image,
    threads: 1,
    detLimit: 64,
  });

  it('loads the runtime once from its same origin URL, with its WebAssembly given, and one thread', async () => {
    const { worker, posted, imported, fake } = start();
    await worker.handle(read(1));
    await worker.handle(read(2));
    expect(imported).toEqual(['u/r']);
    expect(fake.created).toHaveLength(2);
    expect(fake.ort.env.wasm.numThreads).toBe(1);
    expect(fake.ort.env.wasm.wasmPaths).toEqual({ wasm: 'u/w' });
    expect(new TextDecoder().decode(fake.ort.env.wasm.wasmBinary as Uint8Array)).toBe('w');
    expect(posted.filter((m) => m.type === 'loading')).toHaveLength(1);
    const done = posted.filter((m) => m.type === 'done');
    expect(done).toHaveLength(2);
    expect(done[0]?.type === 'done' && done[0].lines[0]?.text).toBe('A1');
    expect(posted.some((m) => m.type === 'progress' && m.share === 1)).toBe(true);
  });

  it('lets every tensor of a photo go when its reading ends', async () => {
    const { worker, fake } = start();
    await worker.handle(read(1));
    expect(fake.disposed.filter((d) => d === 'input')).toHaveLength(2);
    expect(fake.disposed).toContain('det-out');
    expect(fake.disposed).toContain('rec-out');
  });

  it('refuses a file that is not the pinned one, and tries again at the next photo', async () => {
    const { worker, posted } = start(fakeOrt(), 'w');
    await worker.handle(read(1));
    expect(posted.at(-1)).toMatchObject({ type: 'error', id: 1, code: 'load' });
    const again = start();
    await again.worker.handle(read(2));
    expect(again.posted.at(-1)).toMatchObject({ type: 'done', id: 2 });
  });

  it('takes no URL or pin from a message: a URL in it is never fetched or imported', async () => {
    const fetched: string[] = [];
    const fake = fakeOrt();
    const imported: string[] = [];
    const worker = createPaddleWorker(() => undefined, {
      files: workerFiles(),
      importRuntime: (url) => {
        imported.push(url);
        return Promise.resolve(fake.ort);
      },
      readFile: (url) => {
        fetched.push(url);
        return Promise.resolve(new TextEncoder().encode(url.slice(2)).buffer as ArrayBuffer);
      },
      digest: (bytes) => Promise.resolve(new TextDecoder().decode(bytes)),
      decode: () => Promise.resolve(picture),
    });
    await worker.handle({
      ...read(1),
      setup: { urls: { runtime: 'https://elsewhere.test/r' }, sha256: { runtime: 'x' } },
    });
    expect(imported).toEqual(['u/r']);
    expect(fetched.every((url) => url.startsWith('u/'))).toBe(true);
  });

  it('drops a message of another shape unanswered', async () => {
    const { worker, posted, imported } = start();
    const bad: unknown[] = [
      null,
      'read',
      { ...read(1), type: 'other' },
      { ...read(1), id: -1 },
      { ...read(1), id: 1.5 },
      { ...read(1), image: 'not a blob' },
      { ...read(1), threads: 0 },
      { ...read(1), threads: 99 },
      { ...read(1), detLimit: 1e9 },
    ];
    for (const message of bad) await worker.handle(message);
    expect(posted).toEqual([]);
    expect(imported).toEqual([]);
    expect(bad.some(isPaddleRead)).toBe(false);
  });

  it('names memory errors by their text, start failures load, the rest failed', () => {
    expect(paddleErrorCode(new RangeError('Out of memory'), false)).toBe('memory');
    expect(paddleErrorCode(new Error('failed to allocate a buffer'), true)).toBe('memory');
    expect(paddleErrorCode(new PaddleLoadError('network'), false)).toBe('load');
    expect(paddleErrorCode(new Error('no backend'), true)).toBe('load');
    expect(paddleErrorCode(new Error('bad shape'), false)).toBe('failed');
  });
});
