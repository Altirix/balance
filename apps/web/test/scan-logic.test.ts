import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScanFailureReason, ScanJobResponse } from '@balance/schema';
import { ApiError } from '../src/api/client';
import {
  ImageError,
  type ImageErrorCode,
  type PreparedImage,
} from '../src/features/attachments/image';
import {
  SCAN_POLL_GIVE_UP_MS,
  SCAN_POLL_INTERVAL_MS,
  SCAN_POLL_MAX_NETWORK_FAILURES,
} from '../src/features/scan/constants';
import {
  SCAN_FAILURE_KINDS,
  failureFromApiError,
  failureFromImageError,
  failureFromReason,
} from '../src/features/scan/failure';
import {
  sentImages,
  runScan,
  scanMaxPhotos,
  scanMaxTotalBytes,
  type ScanLimits,
  type ScanRunDeps,
} from '../src/features/scan/run';
import { loadScanStatus, resetScanStatus } from '../src/features/scan/status';
import { retryText } from '../src/features/scan/retry-text';
import { ASSIGN_ROUTE_PATTERN, assignPath } from '../src/features/receipt-assign/constants';
import { en } from '../src/i18n/en';
import { JOB_ID, doneJob, restaurantDraft } from './scan-support';

const LIMITS: ScanLimits = {
  enabled: true,
  max_image_bytes: 2_000_000,
  max_image_side: 4096,
  scans_per_group_per_day: 20,
};

const http = (status: number, code: string, retry: number | null = null) =>
  new ApiError('http', status, code, retry);

describe('failure messages', () => {
  it('maps every refusal code of the upload route', () => {
    expect(failureFromApiError(http(429, 'scan_quota_exceeded', 3600), 20)).toEqual({
      kind: 'quota',
      retryAfterSeconds: 3600,
      limit: 20,
    });
    expect(failureFromApiError(http(503, 'scan_busy', 15))).toEqual({
      kind: 'busy',
      retryAfterSeconds: 15,
    });
    expect(failureFromApiError(http(429, 'rate_limited', 9))).toEqual({
      kind: 'busy',
      retryAfterSeconds: 9,
    });
    expect(failureFromApiError(http(413, 'scan_image_too_large')).kind).toBe('too_large');
    expect(failureFromApiError(http(422, 'scan_image_dimensions')).kind).toBe('too_large');
    expect(failureFromApiError(http(422, 'scan_image_invalid')).kind).toBe('not_image');
    expect(failureFromApiError(http(415, 'unsupported_media_type')).kind).toBe('not_image');
    expect(failureFromApiError(http(408, 'scan_image_timeout')).kind).toBe('timeout');
    expect(failureFromApiError(http(404, 'not_found')).kind).toBe('unavailable');
    expect(failureFromApiError(http(401, 'unauthorized')).kind).toBe('access');
    expect(failureFromApiError(http(403, 'pin_required')).kind).toBe('access');
    expect(failureFromApiError(http(410, 'group_deleted')).kind).toBe('access');
    expect(failureFromApiError(http(502, 'x')).kind).toBe('runtime_unavailable');
    expect(failureFromApiError(http(503, 'other')).kind).toBe('runtime_unavailable');
    expect(failureFromApiError(http(400, 'x')).kind).toBe('unknown');
  });

  it('maps no answer to offline, a bad reply and a foreign error to unknown', () => {
    expect(failureFromApiError(new ApiError('network', 0, 'network')).kind).toBe('offline');
    expect(failureFromApiError(new ApiError('response', 200, 'invalid_response')).kind).toBe(
      'unknown',
    );
    expect(failureFromApiError(new Error('x')).kind).toBe('unknown');
  });

  it('maps every reason of a failed job', () => {
    const reasons: Record<ScanFailureReason, string> = {
      runtime_unavailable: 'runtime_unavailable',
      runtime_error: 'runtime_unavailable',
      timeout: 'timeout',
      bad_output: 'bad_output',
      response_too_large: 'bad_output',
      internal: 'runtime_unavailable',
    };
    for (const [reason, kind] of Object.entries(reasons)) {
      expect(failureFromReason(reason as ScanFailureReason).kind).toBe(kind);
    }
  });

  it('maps every image pipeline error', () => {
    const codes: Record<ImageErrorCode, string> = {
      'not-image': 'not_image',
      'too-large': 'too_large',
      dimensions: 'too_large',
      'decode-failed': 'not_image',
      'encode-failed': 'not_image',
      'output-too-large': 'too_large',
      'metadata-left': 'not_image',
      unsupported: 'unknown',
      'pdf-too-large': 'too_large',
      'pdf-active': 'not_image',
      'pdf-locked': 'not_image',
      'pdf-damaged': 'not_image',
    };
    for (const [code, kind] of Object.entries(codes)) {
      expect(failureFromImageError(new ImageError(code as ImageErrorCode)).kind).toBe(kind);
    }
  });

  it('has a message with a way forward for every failure kind', () => {
    const f = en.scan.failure;
    for (const kind of SCAN_FAILURE_KINDS) {
      const entry = f[kind];
      expect(entry.title.length).toBeGreaterThan(0);
      const body =
        kind === 'quota'
          ? f.quota.body(20, 'about 2 hours')
          : kind === 'busy'
            ? f.busy.body('about 5 seconds')
            : (entry as { body: string }).body;
      expect(body).toMatch(/by hand|Try again|Try another|group link|tomorrow/);
    }
    expect(f.quota.body(20, 'about 2 hours')).toContain('20 scans');
    expect(f.quota.body(20, 'about 2 hours')).toContain('about 2 hours');
    expect(f.busy.body('about 15 seconds')).toContain('about 15 seconds');
  });

  it('writes no em dash in any scan string', () => {
    expect(
      JSON.stringify(en.scan, (_k, v) => (typeof v === 'function' ? v(1, 2, 3) : v)),
    ).not.toContain(String.fromCharCode(0x2014));
  });
});

describe('retry text', () => {
  it('counts seconds, minutes, and hours', () => {
    expect(retryText(null)).toBeNull();
    expect(retryText(0.2)).toBe('about 1 second');
    expect(retryText(15)).toBe('about 15 seconds');
    expect(retryText(120)).toBe('about 2 minutes');
    expect(retryText(3600 * 5)).toBe('about 5 hours');
    expect(retryText(3600)).toBe('about 60 minutes');
  });
});

describe('assign route', () => {
  it('fills in the route that the router registers', () => {
    expect(assignPath('abc')).toBe('/expenses/abc/assign');
    expect(ASSIGN_ROUTE_PATTERN).toBe('/expenses/:expenseId/assign');
  });
});

describe('sentImages (one photo)', () => {
  const prepared = (bytes: number): PreparedImage => ({
    blob: new Blob(['x']),
    width: 10,
    height: 10,
    bytes,
    mime: 'image/webp',
    sha256: 'a'.repeat(64),
  });

  it('uses the target side and keeps the first result that fits', async () => {
    const prepare = vi.fn(() => Promise.resolve(prepared(1000)));
    const out = await sentImages([new Blob(['x'])], LIMITS, prepare);
    expect(out.uploads[0]?.mime).toBe('image/webp');
    expect(out.shrunk).toBe(false);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledWith(expect.anything(), { maxSide: 2048 });
  });

  it('never goes above the side the server allows', async () => {
    const prepare = vi.fn(() => Promise.resolve(prepared(1000)));
    await sentImages([new Blob(['x'])], { ...LIMITS, max_image_side: 1200 }, prepare);
    expect(prepare).toHaveBeenCalledWith(expect.anything(), { maxSide: 1200 });
  });

  it('shrinks the side while the file is over the byte limit, then gives up', async () => {
    const sides: number[] = [];
    const prepare = vi.fn((_f: Blob, o: { maxSide: number }) => {
      sides.push(o.maxSide);
      return Promise.resolve(prepared(o.maxSide > 1500 ? 9_000_000 : 1000));
    });
    await sentImages([new Blob(['x'])], LIMITS, prepare);
    expect(sides).toEqual([2048, 1536, 1152]);

    const never = vi.fn(() => Promise.resolve(prepared(9_000_000)));
    await expect(sentImages([new Blob(['x'])], LIMITS, never)).rejects.toMatchObject({
      code: 'too-large',
    });
  });

  it('treats an output over the attachment limit as too big, and passes other errors on', async () => {
    let calls = 0;
    const prepare = vi.fn(() => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new ImageError('output-too-large'))
        : Promise.resolve(prepared(10));
    });
    await sentImages([new Blob(['x'])], LIMITS, prepare);
    expect(calls).toBe(2);
    await expect(
      sentImages([new Blob(['x'])], LIMITS, () => Promise.reject(new ImageError('not-image'))),
    ).rejects.toMatchObject({ code: 'not-image' });
  });
});

describe('sentImages (several photos)', () => {
  const MANY: ScanLimits = {
    ...LIMITS,
    provider: 'anthropic',
    max_photos: 12,
    max_total_image_bytes: 3_000_000,
  };
  const sized = (bytes: number): PreparedImage => ({
    blob: new Blob(['x']),
    width: 10,
    height: 10,
    bytes,
    mime: 'image/webp',
    sha256: 'a'.repeat(64),
  });
  const files = (n: number) => Array.from({ length: n }, (_, i) => new Blob([`p${i}`]));

  it('reads the limits of the server, and treats a missing answer as one photo', () => {
    expect(scanMaxPhotos(MANY)).toBe(12);
    expect(scanMaxPhotos({ ...MANY, max_photos: 4 })).toBe(4);
    expect(scanMaxPhotos(LIMITS)).toBe(1);
    expect(scanMaxTotalBytes(MANY)).toBe(3_000_000);
    expect(scanMaxTotalBytes(LIMITS)).toBe(2_000_000);
    // Never more photos than the app reads, and never less in total than one photo may have.
    expect(scanMaxPhotos({ ...MANY, max_photos: 50 })).toBe(12);
    expect(scanMaxTotalBytes({ ...MANY, max_total_image_bytes: 1000 })).toBe(2_000_000);
  });

  it('keeps the order and does not shrink when all photos fit', async () => {
    const prepare = vi.fn((f: Blob) => Promise.resolve(sized(f.size * 100_000)));
    const out = await sentImages(files(3), MANY, prepare);
    expect(out.shrunk).toBe(false);
    expect(out.uploads).toHaveLength(3);
    expect(prepare).toHaveBeenCalledTimes(3);
    expect(prepare).toHaveBeenCalledWith(expect.anything(), { maxSide: 2048 });
  });

  it('shrinks all photos while they are too big together, and says it did', async () => {
    const sides: number[] = [];
    const prepare = vi.fn((_f: Blob, o: { maxSide: number }) => {
      sides.push(o.maxSide);
      // 4 photos: 900 kB each at 2048 (3.6 MB), 600 kB each at 1536 (2.4 MB).
      return Promise.resolve(sized(o.maxSide > 1600 ? 900_000 : 600_000));
    });
    const out = await sentImages(files(4), MANY, prepare);
    expect(out.shrunk).toBe(true);
    expect(sides).toEqual([2048, 2048, 2048, 2048, 1536, 1536, 1536, 1536]);
  });

  it('shrinks when one photo is over the size of one photo', async () => {
    const prepare = vi.fn((_f: Blob, o: { maxSide: number }) =>
      Promise.resolve(sized(o.maxSide > 1600 ? 2_500_000 : 500_000)),
    );
    const out = await sentImages(files(2), MANY, prepare);
    expect(out.shrunk).toBe(true);
  });

  it('gives up with too-large when no readable size fits', async () => {
    const prepare = vi.fn(() => Promise.resolve(sized(1_900_000)));
    await expect(sentImages(files(3), MANY, prepare)).rejects.toMatchObject({
      code: 'too-large',
    });
  });

  it('passes other image errors on', async () => {
    await expect(
      sentImages(files(2), MANY, () => Promise.reject(new ImageError('not-image'))),
    ).rejects.toMatchObject({ code: 'not-image' });
  });
});

describe('runScan', () => {
  const AUTH = { token: 't', grant: null };
  const image = new Blob(['x']);
  let clock = 0;
  let waits: number[] = [];

  function setup(jobs: (ScanJobResponse | Error)[], extra: Partial<ScanRunDeps> = {}) {
    const stages: string[] = [];
    const controller = new AbortController();
    const queue = [...jobs];
    const deps: ScanRunDeps = {
      prepare: () =>
        Promise.resolve({
          blob: image,
          width: 1,
          height: 1,
          bytes: 10,
          mime: 'image/webp',
          sha256: 'a'.repeat(64),
        }),
      start: vi.fn(() => Promise.resolve({ job_id: JOB_ID, status: 'queued' as const })),
      read: vi.fn(() => {
        const next = queue.shift();
        if (next === undefined) throw new Error('no more jobs');
        return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
      }),
      sleep: (ms) => {
        waits.push(ms);
        clock += ms;
        return Promise.resolve();
      },
      now: () => clock,
      ...extra,
    };
    const run = () =>
      runScan(
        {
          groupId: 'g',
          auth: AUTH,
          files: [image],
          limits: LIMITS,
          signal: controller.signal,
          onStage: (s) => stages.push(s),
        },
        deps,
      );
    return { run, deps, stages, controller };
  }

  beforeEach(() => {
    clock = 0;
    waits = [];
  });

  it('sends the OCR lines only to a server that reads them, and keeps the item lines', async () => {
    const done = { ...doneJob(restaurantDraft(), []), item_lines: [[0], [1, 2], []] };
    const older = setup([done as ScanJobResponse]);
    await runScan(
      {
        groupId: 'g',
        auth: AUTH,
        files: [image],
        limits: LIMITS,
        signal: new AbortController().signal,
        onStage: () => undefined,
        ocr: ['A'],
      },
      older.deps,
    );
    expect(older.deps.start).toHaveBeenCalledWith(
      'g',
      AUTH,
      expect.anything(),
      expect.anything(),
      null,
    );
    const reads = setup([done as ScanJobResponse]);
    const out = await runScan(
      {
        groupId: 'g',
        auth: AUTH,
        files: [image],
        limits: { ...LIMITS, reads_ocr: true },
        signal: new AbortController().signal,
        onStage: () => undefined,
        ocr: ['A'],
      },
      reads.deps,
    );
    expect(reads.deps.start).toHaveBeenCalledWith('g', AUTH, expect.anything(), expect.anything(), [
      'A',
    ]);
    expect(out.kind === 'done' && out.itemLines).toEqual([[0], [1, 2], []]);
  });

  it('polls every 2 seconds until the job is done and returns the draft once', async () => {
    const { run, stages, deps } = setup([
      { job_id: JOB_ID, status: 'queued' },
      { job_id: JOB_ID, status: 'running' },
      { job_id: JOB_ID, status: 'running' },
      doneJob(restaurantDraft(), [{ code: 'total_missing' }]) as ScanJobResponse,
    ]);
    const out = await run();
    expect(out).toMatchObject({ kind: 'done', warnings: [{ code: 'total_missing' }] });
    expect(out.kind === 'done' && out.draft.items).toHaveLength(3);
    expect(waits).toEqual([2000, 2000, 2000, 2000]);
    expect(SCAN_POLL_INTERVAL_MS).toBe(2000);
    expect(stages).toEqual(['preparing', 'uploading', 'queued', 'queued', 'running', 'running']);
    expect(deps.read).toHaveBeenCalledTimes(4);
  });

  it('ends with the reason of a failed job', async () => {
    const reasons: ScanFailureReason[] = [
      'runtime_unavailable',
      'runtime_error',
      'timeout',
      'bad_output',
      'response_too_large',
      'internal',
    ];
    for (const reason of reasons) {
      const { run } = setup([{ job_id: JOB_ID, status: 'failed', reason }]);
      const out = await run();
      expect(out).toEqual({ kind: 'failed', failure: failureFromReason(reason) });
    }
  });

  it('says "not a receipt" for a done job with no items', async () => {
    const { run } = setup([
      doneJob(restaurantDraft({ items: [] }), [{ code: 'no_items' }]) as ScanJobResponse,
    ]);
    expect(await run()).toEqual({ kind: 'failed', failure: { kind: 'not_receipt' } });
  });

  it('maps a refusal of the upload to its failure', async () => {
    const { run } = setup([], {
      start: () => Promise.reject(http(429, 'scan_quota_exceeded', 600)),
    });
    expect(await run()).toEqual({
      kind: 'failed',
      failure: { kind: 'quota', retryAfterSeconds: 600, limit: 20 },
    });
    const busy = setup([], { start: () => Promise.reject(http(503, 'scan_busy', 15)) });
    expect(await busy.run()).toEqual({
      kind: 'failed',
      failure: { kind: 'busy', retryAfterSeconds: 15 },
    });
    const offline = setup([], {
      start: () => Promise.reject(new ApiError('network', 0, 'network')),
    });
    expect(await offline.run()).toEqual({ kind: 'failed', failure: { kind: 'offline' } });
  });

  it('sends several photos as one list in order, and one photo as one upload', async () => {
    const many = setup([doneJob(restaurantDraft()) as ScanJobResponse]);
    const photos = [new Blob(['1']), new Blob(['2']), new Blob(['3'])];
    const limits = { ...LIMITS, max_photos: 3, max_total_image_bytes: 6_000_000 };
    const prepared: string[] = [];
    const out = await runScan(
      {
        groupId: 'g',
        auth: AUTH,
        files: photos,
        limits,
        signal: many.controller.signal,
        onStage: () => undefined,
      },
      {
        ...many.deps,
        prepare: (f) => {
          prepared.push(String(f.size));
          return Promise.resolve({
            blob: f,
            width: 1,
            height: 1,
            bytes: 10,
            mime: 'image/webp',
            sha256: 'a'.repeat(64),
          });
        },
      },
    );
    expect(out).toMatchObject({ kind: 'done', shrunk: false });
    expect(many.deps.start).toHaveBeenCalledTimes(1);
    const sent = vi.mocked(many.deps.start as NonNullable<ScanRunDeps['start']>).mock.calls[0]?.[2];
    expect(Array.isArray(sent) && sent.map((u) => u.blob)).toEqual(photos);

    const one = setup([doneJob(restaurantDraft()) as ScanJobResponse]);
    await one.run();
    const single = vi.mocked(one.deps.start as NonNullable<ScanRunDeps['start']>).mock
      .calls[0]?.[2];
    expect(Array.isArray(single)).toBe(false);
  });

  it('refuses more photos than the server reads, before any request', async () => {
    const { deps, controller } = setup([]);
    const run = (files: Blob[], limits: ScanLimits) =>
      runScan(
        {
          groupId: 'g',
          auth: AUTH,
          files,
          limits,
          signal: controller.signal,
          onStage: () => undefined,
        },
        deps,
      );
    expect(await run([image, image], LIMITS)).toEqual({
      kind: 'failed',
      failure: { kind: 'too_many_photos' },
    });
    expect(await run([image, image, image], { ...LIMITS, max_photos: 2 })).toEqual({
      kind: 'failed',
      failure: { kind: 'too_many_photos' },
    });
    expect(await run([], LIMITS)).toMatchObject({ kind: 'failed' });
    expect(deps.start).not.toHaveBeenCalled();
  });

  it('says the photos are too big together, for several photos only', async () => {
    const limits = { ...LIMITS, max_photos: 3 };
    const big = setup([], {
      prepare: () =>
        Promise.resolve({
          blob: image,
          width: 1,
          height: 1,
          bytes: 1_900_000,
          mime: 'image/webp',
          sha256: 'a'.repeat(64),
        }),
    });
    const make = (files: Blob[]) =>
      runScan(
        {
          groupId: 'g',
          auth: AUTH,
          files,
          limits,
          signal: big.controller.signal,
          onStage: () => undefined,
        },
        big.deps,
      );
    expect(await make([image, image, image])).toEqual({
      kind: 'failed',
      failure: { kind: 'photos_too_large' },
    });
    // A server answer 413 for several photos gets the same words.
    const refused = setup([], { start: () => Promise.reject(http(413, 'scan_image_too_large')) });
    const out = await runScan(
      {
        groupId: 'g',
        auth: AUTH,
        files: [image, image],
        limits,
        signal: refused.controller.signal,
        onStage: () => undefined,
      },
      refused.deps,
    );
    expect(out).toEqual({ kind: 'failed', failure: { kind: 'photos_too_large' } });
    // And the server's own count refusal maps to its words.
    expect(failureFromApiError(http(422, 'scan_too_many_photos'))).toEqual({
      kind: 'too_many_photos',
    });
  });

  it('maps an image the pipeline refuses', async () => {
    const { run, deps } = setup([], {
      prepare: () => Promise.reject(new ImageError('not-image')),
    });
    expect(await run()).toEqual({ kind: 'failed', failure: { kind: 'not_image' } });
    expect(deps.start).not.toHaveBeenCalled();
  });

  it('survives short network gaps and then gives up as offline', async () => {
    const gap = new ApiError('network', 0, 'network');
    const ok = setup([
      gap,
      gap,
      { job_id: JOB_ID, status: 'running' },
      doneJob(restaurantDraft()) as ScanJobResponse,
    ]);
    expect((await ok.run()).kind).toBe('done');

    const lost = setup(Array.from({ length: SCAN_POLL_MAX_NETWORK_FAILURES }, () => gap));
    expect(await lost.run()).toEqual({ kind: 'failed', failure: { kind: 'offline' } });
  });

  it('treats a missing job (404) as a lost scan', async () => {
    const { run } = setup([http(404, 'not_found')]);
    expect(await run()).toEqual({ kind: 'failed', failure: { kind: 'runtime_unavailable' } });
  });

  it('maps another refusal while polling', async () => {
    const { run } = setup([http(401, 'unauthorized')]);
    expect(await run()).toEqual({ kind: 'failed', failure: { kind: 'access' } });
  });

  it('gives up with a timeout when the job never ends', async () => {
    const forever = Array.from({ length: 200 }, () => ({
      job_id: JOB_ID,
      status: 'running' as const,
    }));
    const { run } = setup(forever);
    expect(await run()).toEqual({ kind: 'failed', failure: { kind: 'timeout' } });
    expect(waits.length * SCAN_POLL_INTERVAL_MS).toBeGreaterThan(SCAN_POLL_GIVE_UP_MS);
  });

  it('can be cancelled while it waits, while it uploads, and before it starts', async () => {
    const waiting = setup([{ job_id: JOB_ID, status: 'running' }], {
      sleep: (_ms, signal) =>
        new Promise((_ok, fail) => {
          signal.addEventListener('abort', () => fail(new DOMException('x', 'AbortError')));
        }),
    });
    const pending = waiting.run();
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    waiting.controller.abort();
    expect(await pending).toEqual({ kind: 'cancelled' });

    const uploading = setup([], {
      start: (_g, _a, _u, signal) =>
        new Promise((_ok, fail) => {
          signal?.addEventListener('abort', () => fail(new DOMException('x', 'AbortError')));
        }),
    });
    const up = uploading.run();
    await new Promise((r) => setTimeout(r, 0));
    uploading.controller.abort();
    expect(await up).toEqual({ kind: 'cancelled' });

    const early = setup([]);
    early.controller.abort();
    expect(await early.run()).toEqual({ kind: 'cancelled' });
  });
});

describe('scan status cache', () => {
  afterEach(resetScanStatus);

  it('asks once per session and keeps the answer', async () => {
    const fetcher = vi.fn(() => Promise.resolve({ enabled: false as const }));
    expect(await loadScanStatus(fetcher)).toEqual({ enabled: false });
    expect(await loadScanStatus(fetcher)).toEqual({ enabled: false });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('keeps an enabled answer with its limits', async () => {
    const fetcher = vi.fn(() => Promise.resolve(LIMITS));
    expect(await loadScanStatus(fetcher)).toEqual(LIMITS);
    expect(await loadScanStatus(fetcher)).toEqual(LIMITS);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('gives null with no error when there is no answer, and asks again next time', async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new ApiError('network', 0, 'network'))
      .mockResolvedValueOnce(LIMITS);
    expect(await loadScanStatus(fetcher)).toBeNull();
    expect(await loadScanStatus(fetcher)).toEqual(LIMITS);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
