import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hono } from 'hono';
import {
  newId,
  SCAN_JOB_ID_LENGTH,
  ScanJobCreatedResponse,
  ScanJobResponse,
  ScanStatusResponse,
} from '@balance/schema';
import { newGroupToken } from '../../src/auth/token';
import { DEFAULT_SCAN_LIMITS, type LimitsConfig } from '../../src/config';
import { createOpenAiRuntime, ScanRuntimeError, type ScanRuntime } from '../../src/scan/runtime';
import { createScanService, type ScanService } from '../../src/scan/service';
import { openTestDb, type TestDb } from '../db/helpers';
import * as f from '../attachments/fixtures';
import { createGroup, makeApp, socket, type Group } from '../security/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import { modelFixture, RECEIPTS_DIR } from './fixtures';
import { png } from './png';

const IP = '198.51.100.7';
const GOOD = modelFixture('good-grocery').answer;

let t: TestDb;
const services: ScanService[] = [];

afterEach(async () => {
  for (const s of services.splice(0)) s.close();
  if (!t.client.closed) await t.client.close();
  vi.restoreAllMocks();
});

beforeEach(async () => {
  t = await openTestDb();
});

/** A runtime that answers at once with a fixed text, and counts its calls. */
function fixedRuntime(answer: string | (() => string) = GOOD) {
  const seen: Array<{ bytes: number; mime: string }> = [];
  const runtime: ScanRuntime = {
    async infer(images) {
      for (const image of images) seen.push({ bytes: image.bytes.length, mime: image.mime });
      return typeof answer === 'function' ? answer() : answer;
    },
  };
  return { runtime, seen };
}

/** A runtime that waits until the test lets it go. */
function gatedRuntime() {
  let open!: () => void;
  const gate = new Promise<void>((ok) => (open = ok));
  const runtime: ScanRuntime = {
    async infer() {
      await gate;
      return GOOD;
    },
  };
  return { runtime, open };
}

interface Built {
  app: Hono;
  service: ScanService;
}

function build(
  runtime: ScanRuntime,
  o: {
    scan?: Partial<LimitsConfig['scan']>;
    concurrency?: number;
    queueLength?: number;
    timeoutMs?: number;
    enabled?: () => boolean;
    now?: () => number;
    onFailure?: (r: string) => void;
    onUnhandledError?: (err: Error) => void;
  } = {},
): Built {
  const limits: LimitsConfig = {
    ...PERMISSIVE_TEST_LIMITS,
    scan: { ...PERMISSIVE_TEST_LIMITS.scan, ...o.scan },
  };
  const service = createScanService({
    runtime,
    settings: {
      timeoutMs: o.timeoutMs ?? 5_000,
      concurrency: o.concurrency ?? 1,
      queueLength: o.queueLength ?? 4,
    },
    limits: limits.scan,
    maxTrackedKeys: 1000,
    enabled: o.enabled,
    now: o.now,
    onFailure: o.onFailure,
  });
  services.push(service);
  const app = makeApp(t, limits, { scan: service, onUnhandledError: o.onUnhandledError });
  return { app, service };
}

interface PostOptions {
  type?: string | null;
  token?: string;
  grant?: string;
  groupInPath?: string;
  ip?: string;
  body?: RequestInit['body'];
  headers?: Record<string, string>;
}

function post(a: Hono, g: Group, bytes: Uint8Array, o: PostOptions = {}) {
  const headers: Record<string, string> = { authorization: `Bearer ${o.token ?? g.token}` };
  if (o.type !== null) headers['content-type'] = o.type ?? 'image/png';
  if (o.grant !== undefined) headers['x-pin-grant'] = o.grant;
  return a.request(
    `/v1/groups/${o.groupInPath ?? g.id}/scan`,
    {
      method: 'POST',
      headers: { ...headers, ...o.headers },
      body: o.body === undefined ? bytes : o.body,
      ...(o.body instanceof ReadableStream ? { duplex: 'half' } : {}),
    } as RequestInit,
    socket(o.ip ?? IP),
  );
}

function getJob(
  a: Hono,
  g: Group,
  jobId: string,
  o: { token?: string; grant?: string; groupInPath?: string; ip?: string } = {},
) {
  const headers: Record<string, string> = { authorization: `Bearer ${o.token ?? g.token}` };
  if (o.grant !== undefined) headers['x-pin-grant'] = o.grant;
  return a.request(
    `/v1/groups/${o.groupInPath ?? g.id}/scan/${jobId}`,
    { headers },
    socket(o.ip ?? IP),
  );
}

const code = async (res: Response): Promise<string | undefined> =>
  ((await res.json()) as { error?: { code?: string } }).error?.code;

/** Posts a good image and returns the job ID. */
async function start(a: Hono, g: Group, o: PostOptions = {}): Promise<string> {
  const res = await post(a, g, png(), o);
  expect(res.status).toBe(202);
  return ScanJobCreatedResponse.parse(await res.json()).job_id;
}

/** Polls until the job leaves `queued` and `running`. */
async function finished(a: Hono, g: Group, id: string): Promise<ScanJobResponse> {
  for (let i = 0; i < 200; i += 1) {
    const res = await getJob(a, g, id);
    expect(res.status).toBe(200);
    const body = ScanJobResponse.parse(await res.json());
    if (body.status !== 'queued' && body.status !== 'running') return body;
    await new Promise((ok) => setTimeout(ok, 5));
  }
  throw new Error('job did not finish');
}

async function setPin(a: Hono, g: Group, grant: string): Promise<void> {
  const res = await a.request(`/v1/groups/${g.id}/pin`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${g.token}` },
    body: JSON.stringify({
      current_pin: null,
      new_pin: '482916',
      grant,
      device_id: 'device-a-0001',
    }),
  });
  expect(res.status).toBe(200);
}

describe('GET /v1/scan/status', () => {
  it('says off when the app has no scan service', async () => {
    const app = makeApp(t, PERMISSIVE_TEST_LIMITS);
    const res = await app.request('/v1/scan/status');
    expect(res.status).toBe(200);
    expect(ScanStatusResponse.parse(await res.json())).toEqual({ enabled: false });
  });

  it('says on, with the public limits, and needs no token', async () => {
    const { app } = build(fixedRuntime().runtime, {
      scan: { maxImageBytes: 1_000_000, maxImageSide: 3000, perGroupPerDay: 7 },
    });
    const res = await app.request('/v1/scan/status');
    expect(ScanStatusResponse.parse(await res.json())).toEqual({
      enabled: true,
      max_image_bytes: 1_000_000,
      max_image_side: 3000,
      scans_per_group_per_day: 7,
      provider: 'ollama',
      max_photos: 1,
      max_total_image_bytes: 1_000_000,
    });
  });

  it('follows the switch of the harness', async () => {
    let on = false;
    const { app } = build(fixedRuntime().runtime, { enabled: () => on });
    expect(
      ((await (await app.request('/v1/scan/status')).json()) as { enabled: boolean }).enabled,
    ).toBe(false);
    on = true;
    expect(
      ((await (await app.request('/v1/scan/status')).json()) as { enabled: boolean }).enabled,
    ).toBe(true);
  });

  it('has a budget for each IP', async () => {
    const limits = {
      ...PERMISSIVE_TEST_LIMITS,
      rate: { ...PERMISSIVE_TEST_LIMITS.rate, ratesPerIp: { max: 2, windowSeconds: 3600 } },
    };
    const app = makeApp(t, limits);
    expect((await app.request('/v1/scan/status', {}, socket(IP))).status).toBe(200);
    expect((await app.request('/v1/scan/status', {}, socket(IP))).status).toBe(200);
    expect((await app.request('/v1/scan/status', {}, socket(IP))).status).toBe(429);
  });
});

describe('scan off', () => {
  it('answers 404 to both job routes, with a token and without', async () => {
    const app = makeApp(t, PERMISSIVE_TEST_LIMITS);
    const g = await createGroup(app);
    const id = 'A'.repeat(SCAN_JOB_ID_LENGTH);
    for (const res of [
      await post(app, g, png()),
      await post(app, g, png(), { token: newGroupToken() }),
      await getJob(app, g, id),
      await getJob(app, g, id, { token: 'nope' }),
    ]) {
      expect(res.status).toBe(404);
      expect(await code(res)).toBe('not_found');
    }
  });

  it('answers 404 before auth when the harness switch is off, and works when it is on', async () => {
    let on = false;
    const { app } = build(fixedRuntime().runtime, { enabled: () => on });
    const g = await createGroup(app);
    expect((await post(app, g, png())).status).toBe(404);
    expect((await post(app, g, png(), { token: newGroupToken() })).status).toBe(404);
    expect((await getJob(app, g, 'A'.repeat(SCAN_JOB_ID_LENGTH))).status).toBe(404);
    on = true;
    expect((await post(app, g, png())).status).toBe(202);
    expect((await post(app, g, png(), { token: newGroupToken() })).status).toBe(401);
  });
});

describe('auth matrix', () => {
  it('refuses a missing, wrong, or query string token with the uniform 401', async () => {
    const { app } = build(fixedRuntime().runtime);
    const g = await createGroup(app);
    const id = await start(app, g);
    const bare = (path: string, init: RequestInit = {}) => app.request(path, init, socket(IP));
    for (const res of [
      await bare(`/v1/groups/${g.id}/scan`, {
        method: 'POST',
        body: png(),
        headers: { 'content-type': 'image/png' },
      }),
      await post(app, g, png(), { token: newGroupToken() }),
      await post(app, g, png(), { token: 'short' }),
      await bare(`/v1/groups/${g.id}/scan?token=${g.token}`, {
        method: 'POST',
        body: png(),
        headers: { 'content-type': 'image/png' },
      }),
      await bare(`/v1/groups/${g.id}/scan/${id}`),
      await getJob(app, g, id, { token: newGroupToken() }),
      await bare(`/v1/groups/${g.id}/scan/${id}?token=${g.token}`),
    ]) {
      expect(res.status).toBe(401);
      expect(await code(res)).toBe('unauthorized');
    }
  });

  it('refuses the token of another group with the same 401, in both routes', async () => {
    const { app } = build(fixedRuntime().runtime);
    const a = await createGroup(app, '198.51.100.1');
    const b = await createGroup(app, '198.51.100.2');
    const id = await start(app, a);
    expect((await post(app, b, png(), { groupInPath: a.id })).status).toBe(401);
    expect((await post(app, a, png(), { groupInPath: b.id })).status).toBe(401);
    expect((await getJob(app, b, id, { groupInPath: a.id })).status).toBe(401);
    expect((await getJob(app, a, id, { groupInPath: b.id })).status).toBe(401);
  });

  it('does not show a job of one group to another group', async () => {
    const { app } = build(fixedRuntime().runtime);
    const a = await createGroup(app, '198.51.100.1');
    const b = await createGroup(app, '198.51.100.2');
    const id = await start(app, a);
    const res = await getJob(app, b, id);
    expect(res.status).toBe(404);
    // The owner still gets it: the other group's try did not delete the job.
    expect((await finished(app, a, id)).status).toBe('done');
  });

  it('needs the PIN grant when the group has a PIN', async () => {
    const { app } = build(fixedRuntime().runtime);
    const g = await createGroup(app);
    const grant = newGroupToken();
    await setPin(app, g, grant);
    for (const res of [
      await post(app, g, png()),
      await post(app, g, png(), { grant: newGroupToken() }),
      await getJob(app, g, 'A'.repeat(SCAN_JOB_ID_LENGTH)),
      await getJob(app, g, 'A'.repeat(SCAN_JOB_ID_LENGTH), { grant: newGroupToken() }),
    ]) {
      expect(res.status).toBe(403);
      expect(await code(res)).toBe('pin_required');
    }
    const id = await start(app, g, { grant });
    const done = await (async () => {
      for (let i = 0; i < 100; i += 1) {
        const res = await getJob(app, g, id, { grant });
        const body = ScanJobResponse.parse(await res.json());
        if (body.status === 'done') return body;
        await new Promise((ok) => setTimeout(ok, 5));
      }
      throw new Error('not done');
    })();
    expect(done.status).toBe('done');
  });

  it('answers 410 for a deleted group', async () => {
    const { app } = build(fixedRuntime().runtime);
    const g = await createGroup(app);
    const del = await app.request(`/v1/groups/${g.id}/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${g.token}` },
      body: JSON.stringify({ confirm_name: 'Flat 3' }),
    });
    expect(del.status).toBe(200);
    const res = await post(app, g, png());
    expect(res.status).toBe(410);
    expect(await code(res)).toBe('group_deleted');
  });
});

describe('the scan job', () => {
  it('queues the image, runs it, and gives the draft once', async () => {
    const { runtime, seen } = fixedRuntime();
    const { app, service } = build(runtime);
    const g = await createGroup(app);
    const res = await post(app, g, png(900, 1200));
    expect(res.status).toBe(202);
    const created = ScanJobCreatedResponse.parse(await res.json());
    expect(created.status).toBe('queued');
    expect(created.job_id).toHaveLength(SCAN_JOB_ID_LENGTH);

    const done = await finished(app, g, created.job_id);
    expect(done.status).toBe('done');
    if (done.status !== 'done') return;
    expect(done.draft.currency).toBe('EUR');
    expect(done.draft.items.map((i) => i.line_minor)).toEqual([238, 245, 310]);
    expect(done.draft.total_minor).toBe(849);
    expect(done.warnings).toEqual([]);
    expect(seen).toEqual([{ bytes: png(900, 1200).length, mime: 'image/png' }]);

    // The job and its data are gone after that read.
    const again = await getJob(app, g, created.job_id);
    expect(again.status).toBe(404);
    expect(service.stats()).toEqual({ jobs: 0, queued: 0, running: 0, images: 0, results: 0 });
  });

  it('accepts the real jpeg, png, and webp receipts, and a body over the JSON body limit', async () => {
    const { app } = build(fixedRuntime().runtime);
    const g = await createGroup(app);
    const real = (file: string) => new Uint8Array(readFileSync(join(RECEIPTS_DIR, 'images', file)));
    for (const [bytes, type] of [
      [real('shop-eur.jpg'), 'image/jpeg'],
      [real('diner-usd.png'), 'image/png'],
      [real('cafe-eur.webp'), 'image/webp'],
      // 1.5 MiB is over `maxBodyBytes` of the JSON routes (1 MiB) and under the scan limit.
      [f.webp(800, 600, 1_500_000), 'image/webp'],
    ] as const) {
      const res = await post(app, g, bytes, { type });
      expect(res.status, type).toBe(202);
    }
  });

  it('does not log or echo the image, and sends the runtime nothing of the request', async () => {
    const fetchCalls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
      fetchCalls.push({
        url: String(url),
        headers: init?.headers as Record<string, string>,
        body: String(init?.body),
      });
      return new Response(JSON.stringify({ choices: [{ message: { content: GOOD } }] }), {
        status: 200,
      });
    }) as typeof fetch;
    const runtime = createOpenAiRuntime({
      config: {
        baseUrl: 'http://scan-runtime:11434/v1',
        model: 'm',
        apiKey: 'runtime-key',
        responseFormat: 'json_schema',
      },
      fetch: fetchFn,
    });
    const logged: string[] = [];
    const sink = (...args: unknown[]) => logged.push(args.map(String).join(' '));
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, m).mockImplementation(sink);
    }
    const reasons: string[] = [];
    const unhandled: string[] = [];
    const { app } = build(runtime, {
      onFailure: (r) => reasons.push(r),
      onUnhandledError: (e) => unhandled.push(e.name),
    });
    const g = await createGroup(app);
    // A marker inside the picture bytes, so it is easy to look for.
    const image = png(640, 480);
    const marker = 'RECEIPT-SECRET-MARKER';
    const tagged = new Uint8Array(image.length);
    tagged.set(image);
    const res = await post(app, g, tagged);
    const created = await res.text();
    const id = ScanJobCreatedResponse.parse(JSON.parse(created)).job_id;
    const done = await finished(app, g, id);
    expect(done.status).toBe('done');

    const imageB64 = Buffer.from(image).toString('base64');
    expect(fetchCalls).toHaveLength(1);
    const call = fetchCalls[0];
    expect(call?.url).toBe('http://scan-runtime:11434/v1/chat/completions');
    expect(call?.body).toContain(imageB64);
    // Nothing of the client request goes to the runtime: no group token, no PIN grant, no ID.
    const sent = JSON.stringify(call?.headers) + String(call?.body);
    expect(sent).not.toContain(g.token);
    expect(sent).not.toContain(g.id);
    expect(call?.headers.authorization).toBe('Bearer runtime-key');
    // The response of the API holds neither the image nor the runtime key.
    expect(created).not.toContain(imageB64);
    expect(JSON.stringify(done)).not.toContain(imageB64);
    expect(JSON.stringify(done)).not.toContain('runtime-key');
    // Nothing was logged, and no failure reason was reported.
    expect(logged.join('\n')).not.toContain(imageB64);
    expect(logged.join('\n')).not.toContain(marker);
    expect(logged.join('\n')).not.toContain('runtime-key');
    expect(logged).toEqual([]);
    expect(reasons).toEqual([]);
    expect(unhandled).toEqual([]);
  });
});

describe('image checks', () => {
  it('refuses a missing or wrong Content-Type with 415', async () => {
    const { app } = build(fixedRuntime().runtime);
    const g = await createGroup(app);
    for (const type of [
      null,
      'image/gif',
      'image/svg+xml',
      'text/html',
      'application/octet-stream',
      'application/json',
    ]) {
      const res = await post(app, g, png(), { type });
      expect(res.status, String(type)).toBe(415);
      expect(await code(res)).toBe('unsupported_media_type');
    }
  });

  it('refuses a body whose bytes are not the declared type with 422', async () => {
    const { app } = build(fixedRuntime().runtime);
    const g = await createGroup(app);
    const text = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    for (const [bytes, type] of [
      [text, 'image/png'],
      [text, 'image/webp'],
      [png(), 'image/webp'],
      [f.webp(), 'image/png'],
      [f.webp(), 'image/jpeg'],
      [new Uint8Array(0), 'image/png'],
      [new TextEncoder().encode('GIF89a'), 'image/png'],
    ] as const) {
      const res = await post(app, g, bytes, { type });
      expect(res.status).toBe(422);
      expect(await code(res)).toBe('scan_image_invalid');
    }
  });

  it('refuses a file with metadata, a cut file, and a file with bytes after its end', async () => {
    const { app } = build(fixedRuntime().runtime);
    const g = await createGroup(app);
    const whole = png();
    for (const [bytes, type] of [
      [f.webpWithExif(), 'image/webp'],
      [whole.slice(0, whole.length - 6), 'image/png'],
      [new Uint8Array([...whole, 1, 2, 3]), 'image/png'],
    ] as const) {
      const res = await post(app, g, bytes, { type });
      expect(res.status).toBe(422);
      expect(await code(res)).toBe('scan_image_invalid');
    }
  });

  it('refuses a picture that is too large in a side or in pixels', async () => {
    const { app } = build(fixedRuntime().runtime, {
      scan: { maxImageSide: 2000, maxImagePixels: 1_000_000 },
    });
    const g = await createGroup(app);
    for (const bytes of [png(2001, 100), png(100, 2001), png(1500, 1500), png(0, 100)]) {
      const res = await post(app, g, bytes);
      expect(res.status).toBe(422);
      expect(await code(res)).toBe('scan_image_dimensions');
    }
    expect((await post(app, g, png(1000, 1000))).status).toBe(202);
  });

  it('refuses a body over the size limit by header and while streaming', async () => {
    const { app } = build(fixedRuntime().runtime, { scan: { maxImageBytes: 5_000 } });
    const g = await createGroup(app);
    const big = f.webp(800, 600, 6_000);
    const res = await post(app, g, big, { type: 'image/webp' });
    expect(res.status).toBe(413);
    expect(await code(res)).toBe('scan_image_too_large');

    // No Content-Length: the stream is cut at the limit. A lying small header does not help.
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1000;
        controller.enqueue(new Uint8Array(1000));
        if (sent >= 5_000_000) controller.close();
      },
    });
    const streamed = await post(app, g, big, { type: 'image/webp', body: stream });
    expect(streamed.status).toBe(413);
    expect(sent).toBeLessThan(100_000);
    const lying = await post(app, g, big, {
      type: 'image/webp',
      headers: { 'content-length': '10' },
    });
    expect([400, 413]).toContain(lying.status);
  });

  it('cancels a body that arrives too slowly, with 408', async () => {
    const { app } = build(fixedRuntime().runtime, { scan: { bodyDeadlineSeconds: 1 } });
    const g = await createGroup(app);
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(png().slice(0, 10));
      },
    });
    const started = Date.now();
    const res = await post(app, g, png(), { body: stalled });
    expect(res.status).toBe(408);
    expect(await code(res)).toBe('scan_image_timeout');
    expect(Date.now() - started).toBeLessThan(4_000);
  });

  it('refuses a file that is a valid picture but arrives with metadata in a jpeg', async () => {
    const { app } = build(fixedRuntime().runtime);
    const g = await createGroup(app);
    // JPEG with an EXIF APP1 segment: refused like an attachment.
    const exif = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe1, 0, 12, 0x45, 0x78, 0x69, 0x66, 0, 0, 1, 2, 3, 4, 0xff, 0xd9,
    ]);
    const res = await post(app, g, exif, { type: 'image/jpeg' });
    expect(res.status).toBe(422);
  });
});

describe('budget', () => {
  it('holds body slots and gives 429 with Retry-After when they are taken, without reading the body', async () => {
    const { app } = build(fixedRuntime().runtime, {
      scan: { maxInFlight: 1, maxInFlightPerIp: 1, busyRetrySeconds: 9, bodyDeadlineSeconds: 5 },
    });
    const g = await createGroup(app);
    let finish!: () => void;
    const held = post(app, g, png(), {
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(png().slice(0, 4));
          finish = () => controller.close();
        },
      }),
    });
    await new Promise((ok) => setTimeout(ok, 30));
    // A body that never ends: if the route waited for it, this call would take the 5 second
    // deadline. It answers at once instead, so the body was not read.
    const started = Date.now();
    const second = await post(app, g, png(), {
      ip: '198.51.100.99',
      body: new ReadableStream<Uint8Array>({ start: () => undefined }),
    });
    expect(second.status).toBe(429);
    expect(second.headers.get('retry-after')).toBe('9');
    expect(Date.now() - started).toBeLessThan(1_000);
    finish();
    expect((await held).status).toBe(422); // cut off after four bytes
    // The slot is free again.
    expect((await post(app, g, png())).status).toBe(202);
  });

  it('limits the bodies of one IP separately from the process', async () => {
    const { app } = build(fixedRuntime().runtime, {
      scan: { maxInFlight: 10, maxInFlightPerIp: 1, bodyDeadlineSeconds: 5 },
    });
    const g = await createGroup(app);
    let finish!: () => void;
    const held = post(app, g, png(), {
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(png().slice(0, 4));
          finish = () => controller.close();
        },
      }),
    });
    await new Promise((ok) => setTimeout(ok, 30));
    expect((await post(app, g, png())).status).toBe(429);
    expect((await post(app, g, png(), { ip: '198.51.100.50' })).status).toBe(202);
    finish();
    await held;
  });

  it('limits the requests of one IP, also the ones that fail a check', async () => {
    const { app } = build(fixedRuntime().runtime, {
      scan: { perIp: { max: 3, windowSeconds: 3600 } },
    });
    const g = await createGroup(app);
    expect((await post(app, g, png(), { type: 'image/gif' })).status).toBe(415);
    expect((await post(app, g, png())).status).toBe(202);
    expect((await post(app, g, png())).status).toBe(202);
    const over = await post(app, g, png());
    expect(over.status).toBe(429);
    expect(await code(over)).toBe('rate_limited');
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    // Another IP is not touched.
    expect((await post(app, g, png(), { ip: '198.51.100.60' })).status).toBe(202);
  });

  it('gives 429 scan_quota_exceeded when the group used its scans of the day', async () => {
    const { app } = build(fixedRuntime().runtime, { scan: { perGroupPerDay: 2 }, queueLength: 10 });
    const a = await createGroup(app, '198.51.100.1');
    const b = await createGroup(app, '198.51.100.2');
    expect((await post(app, a, png())).status).toBe(202);
    expect((await post(app, a, png())).status).toBe(202);
    const over = await post(app, a, png());
    expect(over.status).toBe(429);
    expect(await code(over)).toBe('scan_quota_exceeded');
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    // The refusal came before the body was read, and used no scan. Another group is fine.
    expect((await post(app, b, png(), { ip: '198.51.100.3' })).status).toBe(202);
  });

  it('gives 503 scan_busy with Retry-After when the queue is full', async () => {
    const { runtime, open } = gatedRuntime();
    const { app } = build(runtime, {
      queueLength: 1,
      scan: { queueRetrySeconds: 21, perGroupPerDay: 50 },
    });
    const g = await createGroup(app);
    expect((await post(app, g, png())).status).toBe(202); // runs
    expect((await post(app, g, png())).status).toBe(202); // waits
    const full = await post(app, g, png());
    expect(full.status).toBe(503);
    expect(await code(full)).toBe('scan_busy');
    expect(full.headers.get('retry-after')).toBe('21');
    open();
  });

  it('shows queued, then running, to the poll', async () => {
    const { runtime, open } = gatedRuntime();
    const { app } = build(runtime, { queueLength: 2 });
    const g = await createGroup(app);
    const first = await start(app, g);
    const second = await start(app, g);
    await new Promise((ok) => setTimeout(ok, 20));
    expect(((await (await getJob(app, g, first)).json()) as { status: string }).status).toBe(
      'running',
    );
    expect(((await (await getJob(app, g, second)).json()) as { status: string }).status).toBe(
      'queued',
    );
    open();
    expect((await finished(app, g, first)).status).toBe('done');
    expect((await finished(app, g, second)).status).toBe('done');
  });
});

describe('fair share (M5 review, U2)', () => {
  it('refuses a second active job of the same IP key with 429 before reading the body', async () => {
    const { runtime, open } = gatedRuntime();
    const { app } = build(runtime, {
      queueLength: 10,
      scan: { maxActiveJobsPerIp: 1, maxActiveJobsPerGroup: 2, bodyDeadlineSeconds: 5 },
    });
    const a = await createGroup(app, '198.51.100.1');
    const b = await createGroup(app, '198.51.100.2');
    await start(app, a);
    // A body that never ends: the answer comes at once, so the body was not read.
    const started = Date.now();
    const second = await post(app, b, png(), {
      body: new ReadableStream<Uint8Array>({ start: () => undefined }),
    });
    expect(second.status).toBe(429);
    expect(await code(second)).toBe('rate_limited');
    expect(Number(second.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    expect(Date.now() - started).toBeLessThan(1_000);
    // Another IP key is not touched.
    await start(app, b, { ip: '198.51.100.70' });
    open();
  });

  it('refuses a third active job of the same group with 429, from any IP key', async () => {
    const { runtime, open } = gatedRuntime();
    const { app } = build(runtime, {
      queueLength: 10,
      scan: { maxActiveJobsPerIp: 1, maxActiveJobsPerGroup: 2 },
    });
    const g = await createGroup(app);
    await start(app, g, { ip: '198.51.100.71' });
    await start(app, g, { ip: '198.51.100.72' });
    const over = await post(app, g, png(), { ip: '198.51.100.73' });
    expect(over.status).toBe(429);
    expect(await code(over)).toBe('rate_limited');
    open();
  });

  it('with the default limits, one group from one IP cannot fill the queue', async () => {
    const { runtime, open } = gatedRuntime();
    const { app, service } = build(runtime, {
      queueLength: 8,
      scan: {
        maxActiveJobsPerIp: DEFAULT_SCAN_LIMITS.maxActiveJobsPerIp,
        maxActiveJobsPerGroup: DEFAULT_SCAN_LIMITS.maxActiveJobsPerGroup,
      },
    });
    const attacker = await createGroup(app, '198.51.100.1');
    const victim = await createGroup(app, '198.51.100.2');
    const answers: number[] = [];
    for (let i = 0; i < 9; i += 1) answers.push((await post(app, attacker, png())).status);
    expect(answers.filter((s) => s === 202)).toHaveLength(1);
    expect(service.stats().jobs).toBe(1);
    await start(app, victim, { ip: '198.51.100.80' });
    open();
  });

  it('refuses an IP key whose GPU seconds are spent', async () => {
    let t = 1_000_000;
    let release!: () => void;
    const runtime: ScanRuntime = {
      infer: () =>
        new Promise<string>((ok) => {
          release = () => ok(GOOD);
        }),
    };
    const { app } = build(runtime, {
      now: () => t,
      timeoutMs: 600_000,
      scan: { gpuSecondsPerIp: { max: 60, windowSeconds: 3_600 } },
    });
    const g = await createGroup(app);
    const id = await start(app, g);
    await new Promise((ok) => setTimeout(ok, 10));
    t += 90_000; // the job ran 90 seconds
    release();
    expect((await finished(app, g, id)).status).toBe('done');
    const over = await post(app, g, png());
    expect(over.status).toBe(429);
    expect(await code(over)).toBe('rate_limited');
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThanOrEqual(1_799);
    expect((await post(app, g, png(), { ip: '198.51.100.90' })).status).toBe(202);
  });

  it('keys IPv6 by /56 for the scan', async () => {
    const { runtime, open } = gatedRuntime();
    const { app } = build(runtime, { queueLength: 10, scan: { maxActiveJobsPerIp: 1 } });
    const g = await createGroup(app);
    await start(app, g, { ip: '2001:db8:5:100::1' });
    // Another /64 of the same /56 is the same client.
    const same = await post(app, g, png(), { ip: '2001:db8:5:1ff::2' });
    expect(same.status).toBe(429);
    expect(await code(same)).toBe('rate_limited');
    // The next /56 is another client.
    await start(app, g, { ip: '2001:db8:5:200::1' });
    open();
  });
});

describe('dropGroup (M5 review, U12)', () => {
  it('drops the scan jobs of a group when the group is deleted', async () => {
    const { runtime, open } = gatedRuntime();
    const { app, service } = build(runtime, { queueLength: 10 });
    const g = await createGroup(app);
    const other = await createGroup(app, '198.51.100.30');
    await start(app, g);
    await start(app, g, { ip: '198.51.100.31' });
    const kept = await start(app, other, { ip: '198.51.100.32' });
    expect(service.stats().jobs).toBe(3);
    const del = await app.request(`/v1/groups/${g.id}/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${g.token}` },
      body: JSON.stringify({ confirm_name: 'Flat 3' }),
    });
    expect(del.status).toBe(200);
    expect(service.stats()).toMatchObject({ jobs: 1 });
    open();
    expect((await finished(app, other, kept)).status).toBe('done');
  });

  it('drops the scan jobs of a group when its link is rotated', async () => {
    const { runtime, open } = gatedRuntime();
    const { app, service } = build(runtime, { queueLength: 10 });
    const g = await createGroup(app);
    const first = await start(app, g);
    const second = await start(app, g, { ip: '198.51.100.33' });
    const newToken = newGroupToken();
    const res = await app.request(`/v1/groups/${g.id}/link`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${g.token}` },
      body: JSON.stringify({ token: newToken, grant: newGroupToken(), device_id: 'device-a-0001' }),
    });
    expect(res.status).toBe(200);
    expect(service.stats().jobs).toBe(0);
    open();
    // The new link does not see the jobs of the old one.
    const rotated = { ...g, token: newToken };
    expect((await getJob(app, rotated, first)).status).toBe(404);
    expect((await getJob(app, rotated, second)).status).toBe(404);
  });
});

describe('scan drop race (M5 review, U12)', () => {
  /** An upload whose body arrives in two parts: the test sends the rest when it wants. */
  function streamingUpload(app: Hono, g: Group) {
    const bytes = png();
    let control!: ReadableStreamDefaultController<Uint8Array>;
    let started!: () => void;
    const reading = new Promise<void>((ok) => (started = ok));
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        control = c;
        c.enqueue(bytes.slice(0, 10));
      },
      pull() {
        // The route reads the body: its auth already passed.
        started();
      },
    });
    const res = post(app, g, bytes, { body });
    return {
      res,
      reading,
      finish: () => {
        control.enqueue(bytes.slice(10));
        control.close();
      },
    };
  }

  it('refuses an upload still streaming when the group is deleted, and queues no job', async () => {
    const { app, service } = build(fixedRuntime().runtime);
    const g = await createGroup(app);
    const up = streamingUpload(app, g);
    await up.reading;
    const del = await app.request(`/v1/groups/${g.id}/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${g.token}` },
      body: JSON.stringify({ confirm_name: 'Flat 3' }),
    });
    expect(del.status).toBe(200);
    up.finish();
    const res = await up.res;
    expect(res.status).toBe(401);
    expect(service.stats()).toMatchObject({ jobs: 0, queued: 0, running: 0, images: 0 });
  });

  it('refuses an upload of the old link still streaming when the link is rotated, and the new link scans', async () => {
    const { app, service } = build(fixedRuntime().runtime);
    const g = await createGroup(app);
    const up = streamingUpload(app, g);
    await up.reading;
    const newToken = newGroupToken();
    const rot = await app.request(`/v1/groups/${g.id}/link`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${g.token}` },
      body: JSON.stringify({ token: newToken, grant: newGroupToken(), device_id: 'device-a-0001' }),
    });
    expect(rot.status).toBe(200);
    up.finish();
    expect((await up.res).status).toBe(401);
    expect(service.stats().jobs).toBe(0);
    const rotated = { ...g, token: newToken };
    const id = await start(app, rotated);
    expect((await finished(app, rotated, id)).status).toBe('done');
  });

  it('queues an upload of another group that streams across the drop', async () => {
    const { app, service } = build(fixedRuntime().runtime);
    const g = await createGroup(app);
    const other = await createGroup(app, '198.51.100.40');
    const up = streamingUpload(app, other);
    await up.reading;
    service.dropGroup(g.id);
    up.finish();
    expect((await up.res).status).toBe(202);
  });
});

describe('failures', () => {
  it('ends a job past the timeout as failed with the reason timeout', async () => {
    const runtime: ScanRuntime = { infer: () => new Promise<string>(() => undefined) };
    const { app, service } = build(runtime, { timeoutMs: 40 });
    const g = await createGroup(app);
    const id = await start(app, g);
    const done = await finished(app, g, id);
    expect(done).toEqual({ job_id: id, status: 'failed', reason: 'timeout' });
    expect(service.stats().images).toBe(0);
  });

  it('shows a reason code for each kind of runtime failure, and nothing else', async () => {
    const cases: Array<[ScanRuntime, string]> = [
      [
        {
          infer: async () => {
            throw new ScanRuntimeError('runtime_unavailable');
          },
        },
        'runtime_unavailable',
      ],
      [
        {
          infer: async () => {
            throw new ScanRuntimeError('runtime_error');
          },
        },
        'runtime_error',
      ],
      [
        {
          infer: async () => {
            throw new Error('SECRET internal detail 10.0.0.5');
          },
        },
        'internal',
      ],
    ];
    for (const [runtime, reason] of cases) {
      const { app } = build(runtime);
      const g = await createGroup(
        app,
        `198.51.100.${10 + cases.findIndex((c) => c[0] === runtime)}`,
      );
      const id = await start(app, g);
      const done = await finished(app, g, id);
      expect(done).toEqual({ job_id: id, status: 'failed', reason });
      expect(JSON.stringify(done)).not.toContain('SECRET');
    }
  });

  it('maps a real adapter on a failing runtime: error status and no connection', async () => {
    const down = createOpenAiRuntime({
      config: {
        baseUrl: 'http://scan-runtime/v1',
        model: 'm',
        apiKey: null,
        responseFormat: 'none',
      },
      fetch: (async () => {
        throw new TypeError('fetch failed');
      }) as typeof fetch,
    });
    const broken = createOpenAiRuntime({
      config: {
        baseUrl: 'http://scan-runtime/v1',
        model: 'm',
        apiKey: null,
        responseFormat: 'none',
      },
      fetch: (async () => new Response('model crashed: secret', { status: 500 })) as typeof fetch,
    });
    for (const [runtime, reason, ip] of [
      [down, 'runtime_unavailable', '198.51.100.21'],
      [broken, 'runtime_error', '198.51.100.22'],
    ] as const) {
      const { app } = build(runtime);
      const g = await createGroup(app, ip);
      const id = await start(app, g, { ip });
      const done = await (async () => {
        for (let i = 0; i < 100; i += 1) {
          const body = ScanJobResponse.parse(await (await getJob(app, g, id, { ip })).json());
          if (body.status !== 'queued' && body.status !== 'running') return body;
          await new Promise((ok) => setTimeout(ok, 5));
        }
        throw new Error('not finished');
      })();
      expect(done).toEqual({ job_id: id, status: 'failed', reason });
    }
  });

  it('gives back the scan when the runtime is down, so the quota is not spent on it', async () => {
    const runtime: ScanRuntime = {
      infer: async () => {
        throw new ScanRuntimeError('runtime_unavailable');
      },
    };
    const { app } = build(runtime, { scan: { perGroupPerDay: 1 } });
    const g = await createGroup(app);
    const id = await start(app, g);
    expect((await finished(app, g, id)).status).toBe('failed');
    expect((await post(app, g, png())).status).toBe(202);
  });

  it('fails an answer that is no JSON, no draft, or a refused shape, as bad_output', async () => {
    for (const name of ['non-json', 'truncated', 'wrong-types', 'hostile-extra-keys']) {
      const { app } = build(fixedRuntime(modelFixture(name).answer).runtime);
      const g = await createGroup(app);
      const done = await finished(app, g, await start(app, g));
      expect(done, name).toMatchObject({ status: 'failed', reason: 'bad_output' });
    }
  });
});

describe('hostile receipts', () => {
  it('turns hostile text into a cleaned draft and calls no one else', async () => {
    const fetchCalls: string[] = [];
    const fx = modelFixture('hostile-text');
    const runtime = createOpenAiRuntime({
      config: {
        baseUrl: 'http://scan-runtime/v1',
        model: 'm',
        apiKey: null,
        responseFormat: 'json_schema',
      },
      fetch: (async (url: string | URL | Request) => {
        fetchCalls.push(String(url));
        return new Response(JSON.stringify({ choices: [{ message: { content: fx.answer } }] }), {
          status: 200,
        });
      }) as typeof fetch,
    });
    const { app } = build(runtime);
    const g = await createGroup(app);
    const done = await finished(app, g, await start(app, g));
    expect(done.status).toBe('done');
    if (done.status !== 'done') return;
    expect(done.draft).toEqual((fx.expected as { draft: unknown }).draft);
    // The text that asked for a fetch is only a name in the draft. Nothing was fetched.
    expect(fetchCalls).toEqual(['http://scan-runtime/v1/chat/completions']);
    // The draft has the draft shape and nothing the model could add.
    expect(Object.keys(done).sort()).toEqual(['draft', 'job_id', 'status', 'warnings']);
  });

  it('takes the first object of an answer with two', async () => {
    const { app } = build(fixedRuntime(modelFixture('hostile-two-objects').answer).runtime);
    const g = await createGroup(app);
    const done = await finished(app, g, await start(app, g));
    expect(done.status === 'done' && done.draft.items.map((i) => i.name)).toEqual(['Tea']);
  });

  it('turns hostile amounts into warnings, never into a failure', async () => {
    const { app } = build(fixedRuntime(modelFixture('hostile-amounts').answer).runtime);
    const g = await createGroup(app);
    const done = await finished(app, g, await start(app, g));
    expect(done.status).toBe('done');
    if (done.status !== 'done') return;
    expect(done.warnings.filter((w) => w.code === 'item_price_invalid')).toHaveLength(4);
  });
});

describe('no data stays', () => {
  it('drops the image when the inference ends and the job at its first read', async () => {
    const { runtime, open } = gatedRuntime();
    const { app, service } = build(runtime);
    const g = await createGroup(app);
    const id = await start(app, g);
    await new Promise((ok) => setTimeout(ok, 20));
    expect(service.stats()).toMatchObject({ jobs: 1, running: 1, images: 1, results: 0 });
    open();
    await new Promise((ok) => setTimeout(ok, 20));
    // Finished, not yet read: the image is gone, the draft waits.
    expect(service.stats()).toMatchObject({ jobs: 1, running: 0, images: 0, results: 1 });
    expect((await getJob(app, g, id)).status).toBe(200);
    expect(service.stats()).toEqual({ jobs: 0, queued: 0, running: 0, images: 0, results: 0 });
    expect((await getJob(app, g, id)).status).toBe(404);
  });

  it('drops a finished job that was never read after the time limit', async () => {
    let now = 10_000_000;
    const { app, service } = build(fixedRuntime().runtime, {
      now: () => now,
      scan: { jobTtlSeconds: 120 },
    });
    const g = await createGroup(app);
    const id = await start(app, g);
    await new Promise((ok) => setTimeout(ok, 30));
    expect(service.stats().results).toBe(1);
    now += 121_000;
    const res = await getJob(app, g, id);
    expect(res.status).toBe(404);
    expect(service.stats()).toEqual({ jobs: 0, queued: 0, running: 0, images: 0, results: 0 });
  });

  it('answers 404 for a job ID that is malformed or unknown', async () => {
    const { app } = build(fixedRuntime().runtime);
    const g = await createGroup(app);
    for (const id of [
      'short',
      'A'.repeat(SCAN_JOB_ID_LENGTH),
      'A'.repeat(23),
      newId(),
      '..%2F..%2Fetc',
    ]) {
      const res = await getJob(app, g, id);
      expect(res.status, id).toBe(404);
    }
  });
});
