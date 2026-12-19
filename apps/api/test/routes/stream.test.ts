import { serve } from '@hono/node-server';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newGroupToken } from '../../src/auth/token';
import { DEFAULT_LIMITS, type LimitsConfig } from '../../src/config';
import type { Hono } from 'hono';
import { appendEvents, SERVER_CALLER } from '../../src/db/event-store';
import { createSourceHeadListener } from '../../src/sync/head-listener';
import { createFoldingStateLoader } from '../../src/sync/state-loader';
import {
  createStreamHub,
  streamSettings,
  type StreamHub,
  type StreamSettings,
} from '../../src/sync/stream-hub';
import { memberAdded, openTestDb, purgeGroup, type TestDb } from '../db/helpers';
import {
  createGroup,
  expectRateLimited,
  makeApp,
  oneMember,
  pull,
  push,
  socket,
  type Group,
} from '../security/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import { SseReader } from '../sync/sse-reader';

const IP = '198.51.100.1';
const PIN = '482916';
const PIN2 = '730215';

/** Hub settings where no timer fires during a test unless the test asks for it. */
const QUIET: StreamSettings = {
  maxPerGroup: 50,
  maxPerIp: 50,
  maxPerIpPerGroup: 50,
  maxPerInstance: 100,
  heartbeatMs: 60_000,
  recheckMs: 60_000,
  pollMs: 60_000,
  retryMs: 3_000,
  maxLifetimeMs: 3_600_000,
};

/** Permissive limits with an open budget that tests do not hit. */
function limits(stream: Partial<LimitsConfig['stream']> = {}): LimitsConfig {
  return {
    ...PERMISSIVE_TEST_LIMITS,
    stream: {
      ...PERMISSIVE_TEST_LIMITS.stream,
      openPerIp: { max: 1_000_000, windowSeconds: 1 },
      ...stream,
    },
  };
}

let t: TestDb;
let hub: StreamHub;
let app: Hono;
const readers: SseReader[] = [];

/** Builds the hub and the app. `listen` adds the PGlite LISTEN source. */
function setup(settings: Partial<StreamSettings> = {}, listen = false, l = limits()): void {
  hub = createStreamHub({
    db: t.db,
    settings: { ...QUIET, ...settings },
    ...(listen ? { listener: createSourceHeadListener(t.client) } : {}),
  });
  app = makeApp(t, l, { streamHub: hub });
}

async function waitFor(check: () => boolean, ms = 2_000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 10));
  }
}

interface Creds {
  token: string;
  grant?: string;
}

function headers(c: Creds): Record<string, string> {
  const h: Record<string, string> = { authorization: `Bearer ${c.token}` };
  if (c.grant !== undefined) h['x-pin-grant'] = c.grant;
  return h;
}

function openRaw(g: Group, c: Creds = g, ip = IP, init: RequestInit = {}): Promise<Response> {
  return Promise.resolve(
    app.request(`/v1/groups/${g.id}/stream`, { headers: headers(c), ...init }, socket(ip)),
  );
}

/** Opens a stream, expects 200, and reads the first two blocks (ready, head). */
async function open(g: Group, c: Creds = g, ip = IP): Promise<{ r: SseReader; head: number }> {
  const res = await openRaw(g, c, ip);
  expect(res.status).toBe(200);
  const r = new SseReader(res);
  readers.push(r);
  const ready = await r.next();
  expect(ready).not.toBe('end');
  return { r, head: await r.nextHead() };
}

function post(path: string, c: Creds, body: unknown) {
  return app.request(
    `/v1${path}`,
    {
      method: 'POST',
      headers: { ...headers(c), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
    socket(IP),
  );
}

/** Sets a PIN through the API. Returns the grant of the setting device. */
async function setPin(g: Group, c: Creds, pin: string, current: string | null): Promise<string> {
  const grant = newGroupToken();
  const res = await post(`/groups/${g.id}/pin`, c, {
    current_pin: current,
    new_pin: pin,
    grant,
    device_id: 'device-a-0001',
  });
  expect(res.status).toBe(200);
  return grant;
}

beforeEach(async () => {
  t = await openTestDb();
});

afterEach(async () => {
  await Promise.all(readers.splice(0).map((r) => r.cancel()));
  await hub.close();
});

describe('GET /v1/groups/:id/stream', () => {
  it('starts with the retry hint, the heartbeat interval, and the head, as an uncached stream', async () => {
    setup();
    const g = await createGroup(app);
    const res = await openRaw(g);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-store, no-transform');
    expect(res.headers.get('x-accel-buffering')).toBe('no');
    const r = new SseReader(res);
    readers.push(r);
    expect(await r.next()).toEqual({
      event: 'ready',
      data: '{"heartbeat_seconds":60}',
      retry: 3000,
      comment: false,
    });
    expect(await r.next()).toEqual({
      event: 'head',
      data: '{"seq":2}',
      retry: null,
      comment: false,
    });
  });

  it('sends a head notice after a push, with the seq only and no event data', async () => {
    setup();
    const g = await createGroup(app);
    const { r, head } = await open(g);
    expect(head).toBe(2);
    expect((await push(app, g, [oneMember(g, 'Ben')])).status).toBe(200);
    expect(await r.nextHead()).toBe(3);
    expect((await push(app, g, [oneMember(g, 'Chloe'), oneMember(g, 'Dan')])).status).toBe(200);
    expect(await r.nextHead()).toBe(5);
    for (const f of r.frames.filter((x) => x.event === 'head')) {
      expect(Object.keys(JSON.parse(f.data ?? '{}') as object)).toEqual(['seq']);
      expect(f.data).not.toContain('Ben');
    }
  });

  it('a duplicate push sends no notice', async () => {
    setup({ heartbeatMs: 40 });
    const g = await createGroup(app);
    const { r } = await open(g);
    const ben = oneMember(g, 'Ben');
    expect((await push(app, g, [ben])).status).toBe(200);
    expect(await r.nextHead()).toBe(3);
    expect((await push(app, g, [ben])).status).toBe(200);
    // Only heartbeats follow.
    for (let i = 0; i < 3; i++) expect(await r.next()).toMatchObject({ comment: true });
  });

  it('a worker append (server caller, another connection) reaches the stream through LISTEN', async () => {
    setup({}, true);
    await waitFor(() => hub.stats().listening);
    const g = await createGroup(app);
    const { r } = await open(g);
    const out = await appendEvents(t.db, g.id, [memberAdded(g.id, 'Rent bot')], {
      loader: createFoldingStateLoader(),
      caller: SERVER_CALLER,
    });
    expect(out.accepted).toBe(true);
    expect(await r.nextHead()).toBe(3);
  });

  it('without a listener, the poll finds a worker append', async () => {
    setup({ pollMs: 50 });
    const g = await createGroup(app);
    const { r } = await open(g);
    expect(hub.stats().listening).toBe(false);
    await appendEvents(t.db, g.id, [memberAdded(g.id, 'Rent bot')], {
      loader: createFoldingStateLoader(),
      caller: SERVER_CALLER,
    });
    expect(await r.nextHead()).toBe(3);
  });

  it('resumes by the client cursor: a new stream starts with the current head', async () => {
    setup();
    const g = await createGroup(app);
    const first = await open(g);
    await first.r.cancel();
    expect((await push(app, g, [oneMember(g, 'Ben')])).status).toBe(200);
    const second = await open(g);
    expect(second.head).toBe(3);
  });
});

describe('stream auth', () => {
  it('refuses a missing, wrong, or query-string token with the uniform 401', async () => {
    setup();
    const g = await createGroup(app);
    const none = await app.request(`/v1/groups/${g.id}/stream`, {}, socket(IP));
    expect(none.status).toBe(401);
    expect(none.headers.get('www-authenticate')).toBe('Bearer');
    expect((await openRaw(g, { token: newGroupToken() })).status).toBe(401);
    const query = await app.request(`/v1/groups/${g.id}/stream?token=${g.token}`, {}, socket(IP));
    expect(query.status).toBe(401);
    expect(hub.stats().streams).toBe(0);
  });

  it('refuses a token of another group', async () => {
    setup();
    const g = await createGroup(app);
    const other = await createGroup(app);
    expect((await openRaw(g, other)).status).toBe(401);
  });

  it('a group with a PIN needs a grant: 403 pin_required without one', async () => {
    setup();
    const g = await createGroup(app);
    const grant = await setPin(g, g, PIN, null);
    const res = await openRaw(g);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('pin_required');
    await open(g, { token: g.token, grant });
  });
});

describe('stream revocation', () => {
  it('a link rotation closes open streams at once (notice through LISTEN)', async () => {
    setup({}, true);
    await waitFor(() => hub.stats().listening);
    const g = await createGroup(app);
    const b = await open(g);
    const newToken = newGroupToken();
    const res = await post(`/groups/${g.id}/link`, g, {
      token: newToken,
      grant: newGroupToken(),
      device_id: 'device-a-0001',
    });
    expect(res.status).toBe(200);
    await b.r.ended(1_000);
    expect(hub.stats().streams).toBe(0);
    // The new link opens a new stream.
    await open({ id: g.id, token: newToken });
  });

  it('a PIN change revokes the grants and closes their streams', async () => {
    setup({}, true);
    await waitFor(() => hub.stats().listening);
    const g = await createGroup(app);
    const grantA = await setPin(g, g, PIN, null);
    const unlockB = newGroupToken();
    const unlock = await post(`/groups/${g.id}/unlock`, g, {
      pin: PIN,
      grant: unlockB,
      device_id: 'device-b-0002',
    });
    expect(unlock.status).toBe(200);
    const b = await open(g, { token: g.token, grant: unlockB });
    const grantA2 = await setPin(g, { token: g.token, grant: grantA }, PIN2, PIN);
    await b.r.ended(1_000);
    // The device that changed the PIN keeps a stream with its new grant.
    await open(g, { token: g.token, grant: grantA2 });
  });

  it('setting a first PIN closes streams that hold no grant', async () => {
    setup({}, true);
    await waitFor(() => hub.stats().listening);
    const g = await createGroup(app);
    const b = await open(g);
    await setPin(g, g, PIN, null);
    await expect(b.r.ended(1_000)).resolves.toBeUndefined();
  });

  it('without a listener, the periodic re-check closes a revoked stream', async () => {
    setup({ recheckMs: 50 });
    const g = await createGroup(app);
    const b = await open(g);
    const res = await post(`/groups/${g.id}/link`, g, {
      token: newGroupToken(),
      grant: newGroupToken(),
      device_id: 'device-a-0001',
    });
    expect(res.status).toBe(200);
    await b.r.ended(1_000);
  });

  it('a purged group closes its streams', async () => {
    setup({}, true);
    await waitFor(() => hub.stats().listening);
    const g = await createGroup(app);
    const b = await open(g);
    expect(await purgeGroup(t.db, g.id)).toBe(true);
    await b.r.ended(1_000);
  });

  it('a group delete closes its streams at once, and a new open gets 410', async () => {
    setup({}, true);
    await waitFor(() => hub.stats().listening);
    const g = await createGroup(app);
    const b = await open(g);
    const res = await post(`/groups/${g.id}/delete`, g, { confirm_name: 'Flat 3' });
    expect(res.status).toBe(200);
    await b.r.ended(1_000);
    const again = await openRaw(g);
    expect(again.status).toBe(410);
    expect(((await again.json()) as { error: { code: string } }).error.code).toBe('group_deleted');
  });

  it('without a listener, the periodic re-check closes the stream of a deleted group', async () => {
    setup({ recheckMs: 50 });
    const g = await createGroup(app);
    const b = await open(g);
    expect((await post(`/groups/${g.id}/delete`, g, { confirm_name: 'flat 3' })).status).toBe(200);
    await b.r.ended(1_000);
  });

  it('without a listener, the poll closes a stream of a rotated link before the re-check (M3 review, S9)', async () => {
    setup({ pollMs: 40 });
    const g = await createGroup(app);
    const b = await open(g);
    // A stream of another group stays open.
    await open(await createGroup(app));
    const res = await post(`/groups/${g.id}/link`, g, {
      token: newGroupToken(),
      grant: newGroupToken(),
      device_id: 'device-a-0001',
    });
    expect(res.status).toBe(200);
    // The re-check runs every 60 s here, so only the poll can close it this fast.
    await b.r.ended(1_000);
    expect(hub.stats().streams).toBe(1);
  });

  it('without a listener, the poll closes the streams of a revoked PIN grant (M3 review, S9)', async () => {
    setup({ pollMs: 40 });
    const g = await createGroup(app);
    const grantA = await setPin(g, g, PIN, null);
    const unlockB = newGroupToken();
    const unlock = await post(`/groups/${g.id}/unlock`, g, {
      pin: PIN,
      grant: unlockB,
      device_id: 'device-b-0002',
    });
    expect(unlock.status).toBe(200);
    const b = await open(g, { token: g.token, grant: unlockB });
    await setPin(g, { token: g.token, grant: grantA }, PIN2, PIN);
    await b.r.ended(1_000);
  });

  it('without a listener, the poll closes the stream whose grant an unlock at the cap dropped (M3 review, S9)', async () => {
    const base = limits();
    setup({ pollMs: 40 }, false, { ...base, quota: { ...base.quota, maxPinGrantsPerGroup: 1 } });
    const g = await createGroup(app);
    const grantA = await setPin(g, g, PIN, null);
    const a = await open(g, { token: g.token, grant: grantA });
    // The token and the PIN stay the same; only the oldest grant goes.
    const unlock = await post(`/groups/${g.id}/unlock`, g, {
      pin: PIN,
      grant: newGroupToken(),
      device_id: 'device-b-0002',
    });
    expect(unlock.status).toBe(200);
    await a.r.ended(1_000);
  });

  it('without a listener, the poll leaves a stream open when nothing changed (M3 review, S9)', async () => {
    setup({ pollMs: 20, heartbeatMs: 30 });
    const g = await createGroup(app);
    const { r } = await open(g);
    for (let i = 0; i < 3; i++) expect(await r.next()).toMatchObject({ comment: true });
    expect(hub.stats().streams).toBe(1);
  });

  it('closes the stream after its maximum lifetime', async () => {
    setup({ maxLifetimeMs: 60, heartbeatMs: 20 });
    const g = await createGroup(app);
    const b = await open(g);
    await expect(b.r.ended(1_000)).resolves.toBeUndefined();
  });
});

describe('stream limits', () => {
  it('caps streams for each group with 429, and pulls still work (F3)', async () => {
    setup({ maxPerGroup: 2 }, false, limits({ busyRetrySeconds: 30 }));
    const g = await createGroup(app);
    const a = await open(g);
    await open(g);
    const third = await openRaw(g);
    await expectRateLimited(third);
    expect(third.headers.get('retry-after')).toBe('30');
    expect((await pull(app, g)).status).toBe(200);
    // A closed stream frees its place.
    await a.r.cancel();
    await open(g);
  });

  it('caps streams for each IP and for the process', async () => {
    setup({ maxPerIp: 1, maxPerInstance: 2 });
    const g = await createGroup(app);
    const h = await createGroup(app);
    await open(g, g, '198.51.100.7');
    await expectRateLimited(await openRaw(h, h, '198.51.100.7'));
    await open(h, h, '198.51.100.8');
    await expectRateLimited(await openRaw(g, g, '198.51.100.9'));
    expect((await pull(app, g, '198.51.100.7')).status).toBe(200);
  });

  it('caps the streams of one IP inside one group, and other IPs and groups still open (M3 review, S7)', async () => {
    setup({ maxPerIpPerGroup: 2 }, false, limits({ busyRetrySeconds: 30 }));
    const g = await createGroup(app);
    const h = await createGroup(app);
    const a = await open(g, g, '198.51.100.7');
    await open(g, g, '198.51.100.7');
    const third = await openRaw(g, g, '198.51.100.7');
    await expectRateLimited(third);
    expect(third.headers.get('retry-after')).toBe('30');
    await open(g, g, '198.51.100.8');
    await open(h, h, '198.51.100.7');
    expect((await pull(app, g, '198.51.100.7')).status).toBe(200);
    // A closed stream frees its place in the group.
    await a.r.cancel();
    await waitFor(() => hub.stats().streams === 3);
    await open(g, g, '198.51.100.7');
  });

  it('counts IPv6 streams by the /56 for the stream caps (M3 review, S7)', async () => {
    setup({ maxPerIpPerGroup: 2 });
    const g = await createGroup(app);
    await open(g, g, '2001:db8:0:100::1');
    await open(g, g, '2001:db8:0:1ff::1');
    // Another /64 of the same /56 is the same key.
    await expectRateLimited(await openRaw(g, g, '2001:db8:0:1aa::5'));
    // Another /56 is another key.
    await open(g, g, '2001:db8:0:200::1');
  });

  it('ships a cap of 4 streams of one group for each IP (M3 review, S7)', () => {
    expect(DEFAULT_LIMITS.stream.maxPerIpPerGroup).toBe(4);
    expect(streamSettings(DEFAULT_LIMITS.stream as LimitsConfig['stream']).maxPerIpPerGroup).toBe(
      4,
    );
  });

  it('limits stream opens for each IP with its own bucket, not the pull budget', async () => {
    setup({}, false, limits({ openPerIp: { max: 2, windowSeconds: 3600 } }));
    const g = await createGroup(app);
    (await open(g)).r.cancel();
    (await open(g)).r.cancel();
    await expectRateLimited(await openRaw(g));
    expect((await pull(app, g)).status).toBe(200);
  });
});

describe('stream open budget refunds (S8)', () => {
  it('keeps the open token used for a full group cap, so retries spend the IP budget', async () => {
    setup({ maxPerGroup: 1 }, false, limits({ openPerIp: { max: 3, windowSeconds: 3600 } }));
    const g = await createGroup(app);
    const h = await createGroup(app);
    await open(g);
    await expectRateLimited(await openRaw(g));
    await expectRateLimited(await openRaw(g));
    // Three tokens are used now. The group of `h` has room, but the IP budget is empty.
    await expectRateLimited(await openRaw(h));
  });

  it('keeps the open token used for a full IP cap', async () => {
    setup({ maxPerIp: 1 }, false, limits({ openPerIp: { max: 2, windowSeconds: 3600 } }));
    const g = await createGroup(app);
    const a = await open(g);
    await expectRateLimited(await openRaw(g));
    await a.r.cancel();
    await expectRateLimited(await openRaw(g));
  });

  it('gives the open token back for a full process', async () => {
    setup({ maxPerInstance: 1 }, false, limits({ openPerIp: { max: 2, windowSeconds: 3600 } }));
    const g = await createGroup(app);
    const a = await open(g, g, '198.51.100.7');
    for (let i = 0; i < 3; i++) await expectRateLimited(await openRaw(g));
    await a.r.cancel();
    // Refused for the process cap three times, yet this IP still has both tokens.
    const b = await open(g);
    await b.r.cancel();
    await open(g);
  });
});

describe('stream lifetime and memory', () => {
  it('sends heartbeat comments at the configured interval', async () => {
    setup({ heartbeatMs: 30 });
    const g = await createGroup(app);
    const { r } = await open(g);
    expect(await r.next(500)).toEqual({ event: null, data: null, retry: null, comment: true });
  });

  it('frees every record and timer when the client disconnects', async () => {
    setup({ heartbeatMs: 30, pollMs: 30, recheckMs: 30 });
    const g = await createGroup(app);
    const a = await open(g, g, '198.51.100.7');
    const b = await open(g, g, '198.51.100.8');
    expect(hub.stats()).toMatchObject({ streams: 2, groups: 1, ips: 2, timers: 3 });
    await a.r.cancel();
    expect(hub.stats()).toMatchObject({ streams: 1, groups: 1, ips: 1 });
    await b.r.cancel();
    expect(hub.stats()).toEqual({ streams: 0, groups: 0, ips: 0, timers: 0, listening: false });
  });

  it('closes a stream whose client stops reading', async () => {
    setup({ heartbeatMs: 2 });
    const g = await createGroup(app);
    const res = await openRaw(g);
    expect(res.status).toBe(200);
    // Never read: the queue fills with heartbeats and the hub drops the stream.
    await waitFor(() => hub.stats().streams === 0);
    await res.body?.cancel();
  });

  it('on a real Node server, the request timeout does not end a stream, and a disconnect frees it', async () => {
    setup({ heartbeatMs: 50 });
    const g = await createGroup(app);
    const server = serve({
      fetch: app.fetch,
      port: 0,
      hostname: '127.0.0.1',
      serverOptions: { requestTimeout: 200, headersTimeout: 200 },
    });
    await new Promise<void>((ok) => server.once('listening', () => ok()));
    const { port } = server.address() as AddressInfo;
    const abort = new AbortController();
    try {
      const res = await fetch(`http://127.0.0.1:${port}/v1/groups/${g.id}/stream`, {
        headers: headers(g),
        signal: abort.signal,
      });
      expect(res.status).toBe(200);
      const r = new SseReader(res);
      expect(await r.nextHead()).toBe(2);
      const started = Date.now();
      // Heartbeats keep coming well past the 200 ms request timeout.
      while (Date.now() - started < 700) {
        expect(await r.next(500)).toMatchObject({ comment: true });
      }
      expect(hub.stats().streams).toBe(1);
      abort.abort();
      await waitFor(() => hub.stats().streams === 0);
      expect(hub.stats().timers).toBe(0);
    } finally {
      await new Promise<void>((ok) => {
        server.close(() => ok());
        (server as Server).closeAllConnections();
      });
    }
  });

  it('close() ends every stream and refuses new ones', async () => {
    setup();
    const g = await createGroup(app);
    const a = await open(g);
    await hub.close();
    await a.r.ended(1_000);
    await expectRateLimited(await openRaw(g));
  });
});
