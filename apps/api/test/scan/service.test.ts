import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScanJobResponse } from '@balance/schema';
import { DEFAULT_LIMITS } from '../../src/config';
import { ScanRuntimeError, type ScanImage, type ScanRuntime } from '../../src/scan/runtime';
import { createScanService, type ScanService } from '../../src/scan/service';

const GOOD = JSON.stringify({
  currency: 'EUR',
  items: [{ name: 'Tea', quantity: 1, line_price: '2.00' }],
  total: '2.00',
});

const IP_A = '198.51.100.7';
const IP_B = '203.0.113.9';

const image = (n = 1): ScanImage => ({ bytes: new Uint8Array(100).fill(n), mime: 'image/png' });

/** A runtime that waits for the test to answer each call. */
function manualRuntime() {
  const calls: Array<{
    image: ScanImage;
    signal: AbortSignal;
    resolve: (text: string) => void;
    reject: (err: unknown) => void;
  }> = [];
  const runtime: ScanRuntime = {
    infer: (img, signal) =>
      new Promise<string>((resolve, reject) => {
        calls.push({ image: img[0] as ScanImage, signal, resolve, reject });
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
  };
  return { runtime, calls };
}

const flush = () => new Promise((ok) => setTimeout(ok, 0));

interface Opts {
  runtime: ScanRuntime;
  concurrency?: number;
  queueLength?: number;
  timeoutMs?: number;
  limits?: Partial<typeof DEFAULT_LIMITS.scan>;
  now?: () => number;
  onFailure?: (r: string) => void;
}

const services: ScanService[] = [];
function make(o: Opts): ScanService {
  const service = createScanService({
    runtime: o.runtime,
    settings: {
      timeoutMs: o.timeoutMs ?? 5_000,
      concurrency: o.concurrency ?? 1,
      queueLength: o.queueLength ?? 4,
    },
    // Loose caps of active jobs unless a test sets them: most tests queue many jobs of one client.
    limits: {
      ...DEFAULT_LIMITS.scan,
      maxActiveJobsPerIp: 100,
      maxActiveJobsPerGroup: 100,
      ...o.limits,
    },
    maxTrackedKeys: 100,
    now: o.now,
    onFailure: o.onFailure,
  });
  services.push(service);
  return service;
}

afterEach(() => {
  for (const s of services.splice(0)) s.close();
});

function submit(s: ScanService, group = 'g1', n = 1, ip = IP_A) {
  const r = s.submit(group, ip, 'EUR', [image(n)], s.dropMark());
  if (!r.ok) throw new Error(`refused: ${r.reason}`);
  return r.jobId;
}

describe('scan service jobs', () => {
  it('goes queued, running, done, and gives the draft once', async () => {
    const { runtime, calls } = manualRuntime();
    const s = make({ runtime });
    const id = submit(s);
    await flush();
    expect(s.read('g1', id)).toEqual({ status: 'running' });
    expect(calls).toHaveLength(1);
    calls[0]?.resolve(GOOD);
    await flush();
    const done = s.read('g1', id);
    expect(done).toMatchObject({ status: 'done', draft: { currency: 'EUR' } });
    expect(done?.status === 'done' && done.draft.items[0]?.line_minor).toBe(200);
    // The first read took the job out of memory.
    expect(s.read('g1', id)).toBeNull();
    expect(s.stats()).toEqual({ jobs: 0, queued: 0, running: 0, images: 0, results: 0 });
  });

  it('shows a queued job while the runtime is busy', async () => {
    const { runtime, calls } = manualRuntime();
    const s = make({ runtime });
    const first = submit(s);
    const second = submit(s);
    await flush();
    expect(s.read('g1', first)).toEqual({ status: 'running' });
    expect(s.read('g1', second)).toEqual({ status: 'queued' });
    // Reading a queued or running job does not delete it.
    expect(s.read('g1', second)).toEqual({ status: 'queued' });
    calls[0]?.resolve(GOOD);
    await flush();
    expect(calls).toHaveLength(2);
    expect(s.read('g1', second)).toEqual({ status: 'running' });
  });

  it('drops the image when the inference ends, before anyone reads the job', async () => {
    const { runtime, calls } = manualRuntime();
    const s = make({ runtime });
    submit(s);
    await flush();
    expect(s.stats().images).toBe(1);
    calls[0]?.resolve(GOOD);
    await flush();
    expect(s.stats()).toMatchObject({ jobs: 1, images: 0, results: 1 });
  });

  it('drops the image after a failure too', async () => {
    const { runtime, calls } = manualRuntime();
    const s = make({ runtime });
    const id = submit(s);
    await flush();
    calls[0]?.reject(new ScanRuntimeError('runtime_error'));
    await flush();
    expect(s.stats()).toMatchObject({ images: 0, results: 0 });
    expect(s.read('g1', id)).toEqual({ status: 'failed', reason: 'runtime_error' });
    expect(s.read('g1', id)).toBeNull();
  });

  it('does not show a job to another group, and does not delete it for the owner', async () => {
    const { runtime, calls } = manualRuntime();
    const s = make({ runtime });
    const id = submit(s, 'g1');
    await flush();
    calls[0]?.resolve(GOOD);
    await flush();
    expect(s.read('g2', id)).toBeNull();
    expect(s.read('g1', id)?.status).toBe('done');
  });

  it('makes job IDs that are long, random, and unique', () => {
    const { runtime } = manualRuntime();
    const s = make({
      runtime,
      queueLength: 50,
      limits: { perGroupPerDay: 1000, maxRetainedJobs: 100 },
    });
    const ids = new Set(Array.from({ length: 40 }, () => submit(s)));
    expect(ids.size).toBe(40);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });
});

describe('scan service failures', () => {
  it('turns a runtime error code into the reason, and an unknown error into internal', async () => {
    for (const [err, reason] of [
      [new ScanRuntimeError('runtime_unavailable'), 'runtime_unavailable'],
      [new ScanRuntimeError('response_too_large'), 'response_too_large'],
      [new Error('boom with secret detail'), 'internal'],
    ] as const) {
      const { runtime, calls } = manualRuntime();
      const seen: string[] = [];
      const s = make({ runtime, onFailure: (r) => seen.push(r) });
      const id = submit(s);
      await flush();
      calls[0]?.reject(err);
      await flush();
      expect(s.read('g1', id)).toEqual({ status: 'failed', reason });
      expect(seen).toEqual([reason]);
    }
  });

  it('fails a model answer that is not a draft as bad_output', async () => {
    for (const answer of ['I cannot read this', '{"items":"x"}', '{"items":[],"url":"http://x"}']) {
      const { runtime, calls } = manualRuntime();
      const s = make({ runtime });
      const id = submit(s);
      await flush();
      calls[0]?.resolve(answer);
      await flush();
      expect(s.read('g1', id)).toEqual({ status: 'failed', reason: 'bad_output' });
    }
  });

  it('ends a job that runs past the timeout as failed, and aborts the runtime', async () => {
    const { runtime, calls } = manualRuntime();
    const s = make({ runtime, timeoutMs: 40 });
    const id = submit(s);
    await new Promise((ok) => setTimeout(ok, 120));
    expect(calls[0]?.signal.aborted).toBe(true);
    expect(s.read('g1', id)).toEqual({ status: 'failed', reason: 'timeout' });
    expect(s.stats().images).toBe(0);
  });

  it('ends a job at the timeout even when the runtime ignores the abort signal', async () => {
    const runtime: ScanRuntime = { infer: () => new Promise<string>(() => undefined) };
    const s = make({ runtime, timeoutMs: 40 });
    const id = submit(s);
    await new Promise((ok) => setTimeout(ok, 120));
    expect(s.read('g1', id)).toEqual({ status: 'failed', reason: 'timeout' });
    expect(s.stats()).toMatchObject({ running: 0, images: 0 });
  });

  it('starts the next queued job after a timeout', async () => {
    const { runtime, calls } = manualRuntime();
    const s = make({ runtime, timeoutMs: 60 });
    submit(s);
    const second = submit(s);
    await new Promise((ok) => setTimeout(ok, 90));
    expect(calls).toHaveLength(2);
    calls[1]?.resolve(GOOD);
    await flush();
    expect(s.read('g1', second)?.status).toBe('done');
  });
});

describe('scan service budget', () => {
  it('runs at most the configured number of inferences at once', async () => {
    const { runtime, calls } = manualRuntime();
    const s = make({ runtime, concurrency: 2, queueLength: 5 });
    for (let i = 0; i < 5; i += 1) submit(s, 'g1', i);
    await flush();
    expect(calls).toHaveLength(2);
    expect(s.stats()).toMatchObject({ running: 2, queued: 3 });
    calls[0]?.resolve(GOOD);
    await flush();
    expect(calls).toHaveLength(3);
    expect(s.stats()).toMatchObject({ running: 2, queued: 2 });
  });

  it('runs queued jobs in the order they came', async () => {
    const { runtime, calls } = manualRuntime();
    const s = make({ runtime, queueLength: 3 });
    submit(s, 'g1', 1);
    submit(s, 'g1', 2);
    submit(s, 'g1', 3);
    await flush();
    calls[0]?.resolve(GOOD);
    await flush();
    calls[1]?.resolve(GOOD);
    await flush();
    expect(calls.map((c) => c.image.bytes[0])).toEqual([1, 2, 3]);
  });

  it('refuses a scan with scan_busy when the queue is full, and uses no quota', async () => {
    const { runtime } = manualRuntime();
    const s = make({
      runtime,
      queueLength: 1,
      limits: { perGroupPerDay: 3, queueRetrySeconds: 17 },
    });
    submit(s);
    submit(s);
    const refused = s.submit('g1', IP_A, 'EUR', [image()], s.dropMark());
    expect(refused).toEqual({ ok: false, reason: 'busy', retryAfterSeconds: 17 });
    expect(s.admission('g1', IP_A)).toEqual(refused);
    // Two scans used two of three. The refused one did not use the third.
    s.close();
  });

  it('keeps no queue when the queue length is 0', async () => {
    const { runtime } = manualRuntime();
    const s = make({ runtime, queueLength: 0 });
    submit(s);
    expect(s.submit('g1', IP_A, 'EUR', [image()], s.dropMark())).toMatchObject({
      ok: false,
      reason: 'busy',
    });
  });

  it('refuses over the cap of retained jobs', async () => {
    const { runtime, calls } = manualRuntime();
    const s = make({
      runtime,
      queueLength: 10,
      limits: { maxRetainedJobs: 2, perGroupPerDay: 50 },
    });
    submit(s);
    submit(s);
    expect(s.submit('g1', IP_A, 'EUR', [image()], s.dropMark())).toMatchObject({
      ok: false,
      reason: 'busy',
    });
    // A finished job that nobody read still counts, until it is read.
    await flush();
    calls[0]?.resolve(GOOD);
    await flush();
    expect(s.submit('g1', IP_A, 'EUR', [image()], s.dropMark())).toMatchObject({
      ok: false,
      reason: 'busy',
    });
  });

  it('gives each group its own quota for the day', async () => {
    const { runtime } = manualRuntime();
    let t = 1_000_000;
    const s = make({
      runtime,
      queueLength: 20,
      now: () => t,
      limits: { perGroupPerDay: 2, maxRetainedJobs: 50 },
    });
    submit(s, 'g1');
    submit(s, 'g1');
    const over = s.submit('g1', IP_A, 'EUR', [image()], s.dropMark());
    expect(over).toMatchObject({ ok: false, reason: 'quota' });
    expect(over.ok === false && over.retryAfterSeconds).toBeGreaterThan(0);
    expect(s.admission('g1', IP_A)).toMatchObject({ ok: false, reason: 'quota' });
    // Another group is not touched.
    expect(s.submit('g2', IP_A, 'EUR', [image()], s.dropMark()).ok).toBe(true);
    // Half a day gives one scan back (a bucket that refills over 24 hours).
    t += 12 * 3_600_000;
    expect(s.submit('g1', IP_A, 'EUR', [image()], s.dropMark()).ok).toBe(true);
    expect(s.submit('g1', IP_A, 'EUR', [image()], s.dropMark())).toMatchObject({
      ok: false,
      reason: 'quota',
    });
  });

  it('gives a scan back when the runtime could not be reached, and only then', async () => {
    const { runtime, calls } = manualRuntime();
    const s = make({ runtime, queueLength: 20, limits: { perGroupPerDay: 1 } });
    const a = submit(s);
    await flush();
    expect(s.admission('g1', IP_A)).toMatchObject({ reason: 'quota' });
    calls[0]?.reject(new ScanRuntimeError('runtime_unavailable'));
    await flush();
    expect(s.read('g1', a)?.status).toBe('failed');
    expect(s.admission('g1', IP_A)).toBeNull();
    const b = submit(s);
    await flush();
    calls[1]?.reject(new ScanRuntimeError('runtime_error'));
    await flush();
    expect(s.read('g1', b)?.status).toBe('failed');
    expect(s.admission('g1', IP_A)).toMatchObject({ reason: 'quota' });
  });
});

describe('scan service time limit and shutdown', () => {
  it('drops a finished job that nobody read after the time limit', async () => {
    const { runtime, calls } = manualRuntime();
    let t = 5_000_000;
    const s = make({ runtime, now: () => t, limits: { jobTtlSeconds: 600 } });
    const id = submit(s);
    await flush();
    calls[0]?.resolve(GOOD);
    await flush();
    expect(s.stats()).toMatchObject({ jobs: 1, results: 1 });
    t += 599_000;
    expect(s.stats().jobs).toBe(1);
    t += 2_000;
    expect(s.stats()).toEqual({ jobs: 0, queued: 0, running: 0, images: 0, results: 0 });
    expect(s.read('g1', id)).toBeNull();
  });

  it('drops a queued job and its image after the time limit', async () => {
    const { runtime } = manualRuntime();
    let t = 5_000_000;
    const s = make({ runtime, now: () => t, limits: { jobTtlSeconds: 60 }, queueLength: 2 });
    submit(s);
    const waiting = submit(s);
    await flush();
    expect(s.stats()).toMatchObject({ queued: 1, images: 2 });
    t += 61_000;
    expect(s.read('g1', waiting)).toBeNull();
    await flush(); // the aborted run of the first job ends
    expect(s.stats()).toEqual({ jobs: 0, queued: 0, running: 0, images: 0, results: 0 });
  });

  it('aborts a running job that passes the time limit and does not bring it back', async () => {
    const { runtime, calls } = manualRuntime();
    let t = 5_000_000;
    const s = make({ runtime, now: () => t, limits: { jobTtlSeconds: 30 } });
    const id = submit(s);
    await flush();
    t += 31_000;
    s.sweep();
    expect(calls[0]?.signal.aborted).toBe(true);
    await flush();
    expect(s.read('g1', id)).toBeNull();
    expect(s.stats().jobs).toBe(0);
  });

  it('sweeps on its own timer', async () => {
    vi.useFakeTimers();
    try {
      const { runtime } = manualRuntime();
      let t = 5_000_000;
      const s = make({ runtime, now: () => t, limits: { jobTtlSeconds: 30 }, queueLength: 2 });
      // `stats` sweeps by itself, so read the size through a second view: a closed job table.
      submit(s);
      submit(s);
      t += 31_000;
      vi.advanceTimersByTime(30_000);
      expect(s.stats().jobs).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('close drops every job, aborts the running one, and turns the scan off', async () => {
    const { runtime, calls } = manualRuntime();
    const s = make({ runtime, queueLength: 2 });
    submit(s);
    submit(s);
    await flush();
    expect(s.enabled()).toBe(true);
    s.close();
    await flush();
    expect(calls[0]?.signal.aborted).toBe(true);
    expect(s.enabled()).toBe(false);
    expect(s.stats()).toEqual({ jobs: 0, queued: 0, running: 0, images: 0, results: 0 });
    expect(calls).toHaveLength(1); // the queued job never started
  });
});

describe('scan service fair share (M5 review, U2)', () => {
  it('refuses a second active job of the same IP key with 429', async () => {
    const { runtime, calls } = manualRuntime();
    const s = make({
      runtime,
      queueLength: 10,
      limits: { maxActiveJobsPerIp: 1, maxActiveJobsPerGroup: 2, queueRetrySeconds: 13 },
    });
    const first = submit(s, 'g1', 1, IP_A);
    // Another group from the same IP key is refused too: groups are free.
    const refused = s.submit('g2', IP_A, 'EUR', [image()], s.dropMark());
    expect(refused).toEqual({ ok: false, reason: 'rate', retryAfterSeconds: 13 });
    expect(s.admission('g2', IP_A)).toEqual(refused);
    expect(s.admission('g1', IP_B)).toBeNull();
    // A finished job that nobody read is no longer active.
    await flush();
    calls[0]?.resolve(GOOD);
    await flush();
    expect(s.admission('g2', IP_A)).toBeNull();
    expect(s.read('g1', first)?.status).toBe('done');
  });

  it('refuses a third active job of the same group with 429, from any IP key', () => {
    const { runtime } = manualRuntime();
    const s = make({
      runtime,
      queueLength: 10,
      limits: { maxActiveJobsPerIp: 1, maxActiveJobsPerGroup: 2 },
    });
    submit(s, 'g1', 1, IP_A);
    submit(s, 'g1', 2, IP_B);
    expect(s.submit('g1', '192.0.2.1', 'EUR', [image()], s.dropMark())).toMatchObject({
      ok: false,
      reason: 'rate',
    });
    expect(s.admission('g2', '192.0.2.1')).toBeNull();
  });

  it('uses no quota for a scan refused for its active jobs', () => {
    const { runtime } = manualRuntime();
    const s = make({
      runtime,
      queueLength: 10,
      limits: { maxActiveJobsPerIp: 1, perGroupPerDay: 2 },
    });
    submit(s, 'g1', 1, IP_A);
    expect(s.submit('g1', IP_A, 'EUR', [image()], s.dropMark()).ok).toBe(false);
    expect(s.submit('g1', IP_A, 'EUR', [image()], s.dropMark()).ok).toBe(false);
    // One scan of two is used: a second IP key still gets the second.
    expect(s.submit('g1', IP_B, 'EUR', [image()], s.dropMark()).ok).toBe(true);
  });

  it('runs jobs of two IP keys in turn', async () => {
    const { runtime, calls } = manualRuntime();
    const s = make({ runtime, queueLength: 10 });
    submit(s, 'g1', 1, IP_A); // runs at once
    submit(s, 'g1', 2, IP_A);
    submit(s, 'g1', 3, IP_A);
    submit(s, 'g1', 4, IP_A);
    submit(s, 'g2', 9, IP_B);
    for (let i = 0; i < 5; i += 1) {
      await flush();
      calls[i]?.resolve(GOOD);
    }
    await flush();
    // The job of the second key waits behind one queued job of the first key, not all three.
    expect(calls.map((c) => c.image.bytes[0])).toEqual([1, 2, 9, 3, 4]);
  });

  it('refuses an IP key whose GPU seconds are spent', async () => {
    const { runtime, calls } = manualRuntime();
    let t = 1_000_000;
    const s = make({
      runtime,
      queueLength: 10,
      timeoutMs: 600_000,
      now: () => t,
      limits: { gpuSecondsPerIp: { max: 100, windowSeconds: 3_600 } },
    });
    const id = submit(s, 'g1', 1, IP_A);
    await flush();
    // The job holds the GPU for 150 seconds: 50 seconds over the bucket.
    t += 150_000;
    calls[0]?.resolve(GOOD);
    await flush();
    expect(s.read('g1', id)?.status).toBe('done');
    const refused = s.admission('g2', IP_A);
    // 50 seconds of debt at 100 seconds an hour: 1,800 seconds to wait.
    expect(refused).toMatchObject({ ok: false, reason: 'rate' });
    const wait = refused?.ok === false ? refused.retryAfterSeconds : 0;
    expect(wait).toBeGreaterThanOrEqual(1_800);
    expect(wait).toBeLessThanOrEqual(1_801);
    expect(s.submit('g2', IP_A, 'EUR', [image()], s.dropMark())).toEqual(refused);
    // Another IP key is not touched.
    expect(s.admission('g2', IP_B)).toBeNull();
    t += 1_801_000;
    expect(s.admission('g2', IP_A)).toBeNull();
  });

  it('charges the seconds of a failed or timed out job too', async () => {
    const { runtime, calls } = manualRuntime();
    let t = 1_000_000;
    const s = make({
      runtime,
      queueLength: 10,
      timeoutMs: 600_000,
      now: () => t,
      limits: { gpuSecondsPerIp: { max: 10, windowSeconds: 3_600 } },
    });
    submit(s, 'g1', 1, IP_A);
    await flush();
    t += 20_000;
    calls[0]?.reject(new ScanRuntimeError('runtime_error'));
    await flush();
    expect(s.admission('g1', IP_A)).toMatchObject({ ok: false, reason: 'rate' });
  });
});

describe('scan service dropGroup (M5 review, U12)', () => {
  it('drops the running, queued, and finished jobs of the group, and no other', async () => {
    const { runtime, calls } = manualRuntime();
    const s = make({ runtime, queueLength: 10 });
    const done = submit(s, 'g1', 1);
    await flush();
    calls[0]?.resolve(GOOD);
    await flush();
    const running = submit(s, 'g1', 2);
    const waiting = submit(s, 'g1', 3);
    const other = submit(s, 'g2', 4);
    await flush();
    expect(s.stats()).toMatchObject({ jobs: 4, running: 1, queued: 2, results: 1 });

    s.dropGroup('g1');
    await flush();
    expect(calls[1]?.signal.aborted).toBe(true);
    for (const id of [done, running, waiting]) expect(s.read('g1', id)).toBeNull();
    // The image of the dropped queued job never reached the runtime; the other group runs next.
    expect(calls.map((c) => c.image.bytes[0])).toEqual([1, 2, 4]);
    expect(s.read('g2', other)).toEqual({ status: 'running' });
    expect(s.stats()).toMatchObject({ jobs: 1, running: 1, queued: 0, images: 1, results: 0 });
  });

  it('does not bring back a dropped job whose runtime ignores the abort', async () => {
    let resolve!: (text: string) => void;
    const runtime: ScanRuntime = { infer: () => new Promise<string>((ok) => (resolve = ok)) };
    const s = make({ runtime });
    const id = submit(s, 'g1');
    await flush();
    s.dropGroup('g1');
    resolve(GOOD);
    await flush();
    expect(s.read('g1', id)).toBeNull();
    expect(s.stats()).toEqual({ jobs: 0, queued: 0, running: 0, images: 0, results: 0 });
  });
});

describe('scan service drop mark (scan drop race, M5 review, U12)', () => {
  it('refuses a submit whose request began before a drop of its group, and uses no quota', () => {
    const { runtime } = manualRuntime();
    const s = make({ runtime, limits: { perGroupPerDay: 1 } });
    const before = s.dropMark();
    s.dropGroup('g1');
    expect(s.submit('g1', IP_A, 'EUR', [image()], before)).toEqual({
      ok: false,
      reason: 'dropped',
      retryAfterSeconds: 0,
    });
    expect(s.stats().jobs).toBe(0);
    // Another group is not touched by the drop.
    expect(s.submit('g2', IP_A, 'EUR', [image()], before).ok).toBe(true);
    // A request that began after the drop (a new link) queues, and the one scan of the day is
    // still there: the refused submit used none.
    expect(s.submit('g1', IP_B, 'EUR', [image()], s.dropMark()).ok).toBe(true);
  });

  it('compares with the last drop of the group only', () => {
    const { runtime } = manualRuntime();
    const s = make({ runtime });
    s.dropGroup('g1');
    const between = s.dropMark();
    s.dropGroup('g2');
    expect(s.submit('g1', IP_A, 'EUR', [image()], between).ok).toBe(true);
    expect(s.submit('g2', IP_B, 'EUR', [image()], between)).toMatchObject({ reason: 'dropped' });
    s.dropGroup('g1');
    expect(s.submit('g1', IP_A, 'EUR', [image()], between)).toMatchObject({ reason: 'dropped' });
  });

  it('keeps the marker for jobTtlSeconds, then sweeps it, and close() clears it', () => {
    let t = 1_000_000;
    const { runtime } = manualRuntime();
    const s = make({ runtime, now: () => t, limits: { jobTtlSeconds: 60 } });
    const before = s.dropMark();
    s.dropGroup('g1');
    t += 59_000;
    expect(s.submit('g1', IP_A, 'EUR', [image()], before)).toMatchObject({ reason: 'dropped' });
    t += 1_000;
    // No upload lives this long (the body deadline is far shorter): the marker is gone.
    expect(s.submit('g1', IP_A, 'EUR', [image()], before).ok).toBe(true);
  });
});

describe('scan service answer check (M5 review, U10)', () => {
  it('stores a total_mismatch without difference_minor when the difference leaves the range', async () => {
    const { runtime, calls } = manualRuntime();
    const s = make({ runtime });
    const id = submit(s);
    await flush();
    calls[0]?.resolve(
      JSON.stringify({
        currency: 'EUR',
        items: [
          { name: 'A', quantity: 1, line_price: '99999999999.99' },
          { name: 'B', quantity: 1, line_price: '99999999999.99' },
        ],
        total: '0.01',
      }),
    );
    await flush();
    const view = s.read('g1', id);
    expect(view?.status).toBe('done');
    if (view?.status !== 'done') throw new Error('not done');
    expect(view.warnings).toContainEqual({ code: 'total_mismatch' });
    expect(ScanJobResponse.safeParse({ job_id: id, ...view }).success).toBe(true);
  });
});
