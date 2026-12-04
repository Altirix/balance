import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { newGroupToken } from '../../src/auth/token';
import { createRateLimiter, normalizeIp } from '../../src/security/rate-limit';
import { openTestDb, type TestDb } from '../db/helpers';
import {
  createGroup,
  createGroupRaw,
  expectRateLimited,
  limitsWith,
  makeApp,
  oneMember,
  pull,
  push,
  socket,
} from './helpers';

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(async () => {
  await t.client.close();
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

const sec = (n: number) => vi.advanceTimersByTime(n * 1000);

describe('token bucket', () => {
  it('refuses at the limit and recovers after the window', () => {
    const l = createRateLimiter({ budget: { max: 3, windowSeconds: 60 }, maxKeys: 10 });
    for (let i = 0; i < 3; i += 1) expect(l.take('k').allowed).toBe(true);
    const refused = l.take('k');
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterSeconds).toBe(20);
    sec(20);
    expect(l.take('k').allowed).toBe(true);
    expect(l.take('k').allowed).toBe(false);
    sec(60);
    for (let i = 0; i < 3; i += 1) expect(l.take('k').allowed).toBe(true);
  });

  it('keeps keys apart', () => {
    const l = createRateLimiter({ budget: { max: 1, windowSeconds: 60 }, maxKeys: 10 });
    expect(l.take('a').allowed).toBe(true);
    expect(l.take('a').allowed).toBe(false);
    expect(l.take('b').allowed).toBe(true);
  });

  it('never tracks more keys than the cap and drops the oldest first', () => {
    const l = createRateLimiter({ budget: { max: 1, windowSeconds: 3600 }, maxKeys: 5 });
    for (let i = 0; i < 100; i += 1) {
      l.take(`key-${i}`);
      expect(l.size()).toBeLessThanOrEqual(5);
    }
    expect(l.size()).toBe(5);
    // The oldest key was dropped, so it starts with a full bucket again.
    expect(l.take('key-0').allowed).toBe(true);
    // A recent key is still empty.
    expect(l.take('key-99').allowed).toBe(false);
  });

  it('drops keys that have refilled', () => {
    const l = createRateLimiter({ budget: { max: 2, windowSeconds: 10 }, maxKeys: 3 });
    l.take('a');
    l.take('b');
    sec(10);
    l.take('c');
    l.take('d');
    expect(l.size()).toBeLessThanOrEqual(3);
  });

  it('maps addresses to keys', () => {
    expect(normalizeIp('203.0.113.9')).toBe('203.0.113.9');
    expect(normalizeIp('::ffff:203.0.113.9')).toBe('203.0.113.9');
    expect(normalizeIp('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe(normalizeIp('2001:db8:1:2::1'));
    expect(normalizeIp('not an ip')).toBeNull();
  });
});

describe('group creation budget', () => {
  it('returns 429 with Retry-After at the limit and recovers', async () => {
    const app = makeApp(t, limitsWith({ groupCreate: { max: 2, windowSeconds: 60 } }));
    await createGroup(app);
    await createGroup(app);
    const third = await createGroupRaw(app);
    await expectRateLimited(third.res);
    expect(third.res.headers.get('retry-after')).toBe('30');
    sec(30);
    expect((await createGroupRaw(app)).res.status).toBe(201);
  });

  it('is per IP', async () => {
    const app = makeApp(t, limitsWith({ groupCreate: { max: 1, windowSeconds: 60 } }));
    await createGroup(app, '203.0.113.1');
    await expectRateLimited((await createGroupRaw(app, '203.0.113.1')).res);
    expect((await createGroupRaw(app, '203.0.113.2')).res.status).toBe(201);
  });
});

describe('failed auth budget', () => {
  const badGet = (app: ReturnType<typeof makeApp>, id: string, ip = '203.0.113.5', xff?: string) =>
    app.request(
      `/v1/groups/${id}`,
      {
        headers: {
          authorization: `Bearer ${newGroupToken()}`,
          ...(xff === undefined ? {} : { 'x-forwarded-for': xff }),
        },
      },
      socket(ip),
    );

  it('cannot be bypassed by varying the token', async () => {
    const app = makeApp(t, limitsWith({ authFailure: { max: 3, windowSeconds: 60 } }));
    const g = await createGroup(app);
    for (let i = 0; i < 3; i += 1) expect((await badGet(app, g.id)).status).toBe(401);
    await expectRateLimited(await badGet(app, g.id));
    // Even the right token is refused until the window passes, so guesses stay slow.
    await expectRateLimited(await pull(app, g, '203.0.113.5'));
    sec(60);
    expect((await pull(app, g, '203.0.113.5')).status).toBe(200);
  });

  it('counts a token for another group and a missing header too', async () => {
    const app = makeApp(t, limitsWith({ authFailure: { max: 2, windowSeconds: 60 } }));
    const a = await createGroup(app);
    const b = await createGroup(app);
    const wrongGroup = await app.request(
      `/v1/groups/${a.id}`,
      { headers: { authorization: `Bearer ${b.token}` } },
      socket('203.0.113.6'),
    );
    expect(wrongGroup.status).toBe(401);
    const none = await app.request(`/v1/groups/${a.id}`, {}, socket('203.0.113.6'));
    expect(none.status).toBe(401);
    await expectRateLimited(await badGet(app, a.id, '203.0.113.6'));
  });

  it('does not count good requests and is per IP', async () => {
    const app = makeApp(t, limitsWith({ authFailure: { max: 1, windowSeconds: 60 } }));
    const g = await createGroup(app);
    for (let i = 0; i < 5; i += 1) expect((await pull(app, g)).status).toBe(200);
    expect((await badGet(app, g.id, '203.0.113.7')).status).toBe(401);
    await expectRateLimited(await badGet(app, g.id, '203.0.113.7'));
    expect((await badGet(app, g.id, '203.0.113.8')).status).toBe(401);
  });

  it('leaves the health check open', async () => {
    const app = makeApp(t, limitsWith({ authFailure: { max: 1, windowSeconds: 60 } }));
    await badGet(app, 'x', '203.0.113.9');
    const res = await app.request('/v1/healthz', {}, socket('203.0.113.9'));
    expect(res.status).toBe(200);
  });
});

describe('event budgets', () => {
  it('limits push for each group, not across groups', async () => {
    const app = makeApp(t, limitsWith({ pushPerGroup: { max: 2, windowSeconds: 60 } }));
    const a = await createGroup(app);
    const b = await createGroup(app);
    expect((await push(app, a, [oneMember(a, 'M1')])).status).toBe(200);
    expect((await push(app, a, [oneMember(a, 'M2')])).status).toBe(200);
    const refused = await push(app, a, [oneMember(a, 'M3')]);
    await expectRateLimited(refused);
    expect((await push(app, b, [oneMember(b, 'M1')])).status).toBe(200);
    sec(60);
    expect((await push(app, a, [oneMember(a, 'M3')])).status).toBe(200);
  });

  it('limits push for each IP across groups', async () => {
    const app = makeApp(t, limitsWith({ pushPerIp: { max: 2, windowSeconds: 60 } }));
    const a = await createGroup(app);
    const b = await createGroup(app);
    expect((await push(app, a, [oneMember(a, 'M1')])).status).toBe(200);
    expect((await push(app, b, [oneMember(b, 'M1')])).status).toBe(200);
    await expectRateLimited(await push(app, a, [oneMember(a, 'M2')]));
    expect((await push(app, a, [oneMember(a, 'M2')], '203.0.113.50')).status).toBe(200);
  });

  it('limits pull for each group and IP, with its own budget', async () => {
    const app = makeApp(
      t,
      limitsWith({
        pushPerGroup: { max: 1, windowSeconds: 60 },
        pullPerGroup: { max: 3, windowSeconds: 60 },
      }),
    );
    const a = await createGroup(app);
    const b = await createGroup(app);
    expect((await push(app, a, [oneMember(a, 'M1')])).status).toBe(200);
    for (let i = 0; i < 3; i += 1) expect((await pull(app, a)).status).toBe(200);
    await expectRateLimited(await pull(app, a));
    expect((await pull(app, b)).status).toBe(200);
    sec(60);
    expect((await pull(app, a)).status).toBe(200);

    const byIp = makeApp(t, limitsWith({ pullPerIp: { max: 1, windowSeconds: 60 } }));
    const c = await createGroup(byIp);
    expect((await pull(byIp, c)).status).toBe(200);
    await expectRateLimited(await pull(byIp, c));
    expect((await pull(byIp, c, '203.0.113.60')).status).toBe(200);
  });

  it('does not count a push that auth refused against the group', async () => {
    const app = makeApp(t, limitsWith({ pushPerGroup: { max: 1, windowSeconds: 60 } }));
    const g = await createGroup(app);
    const bad = await push(app, { ...g, token: newGroupToken() }, [oneMember(g, 'M1')]);
    expect(bad.status).toBe(401);
    expect((await push(app, g, [oneMember(g, 'M1')])).status).toBe(200);
  });
});

describe('proxy header', () => {
  const failing = (app: ReturnType<typeof makeApp>, ip: string, xff: string) =>
    app.request(
      '/v1/groups/00000000-0000-4000-8000-000000000000',
      { headers: { authorization: `Bearer ${newGroupToken()}`, 'x-forwarded-for': xff } },
      socket(ip),
    );

  it('is ignored unless TRUST_PROXY is on', async () => {
    const app = makeApp(t, limitsWith({ authFailure: { max: 1, windowSeconds: 60 } }), {
      config: { maxBodyBytes: 1_048_576, version: 'test', trustProxy: false },
    });
    expect((await failing(app, '203.0.113.20', '192.0.2.1')).status).toBe(401);
    // A new forwarded address does not help: the socket address is the key.
    await expectRateLimited(await failing(app, '203.0.113.20', '192.0.2.2'));
    // A new socket address does.
    expect((await failing(app, '203.0.113.21', '192.0.2.1')).status).toBe(401);
  });

  it('is used when TRUST_PROXY is on, and only its last entry counts', async () => {
    const app = makeApp(t, limitsWith({ authFailure: { max: 1, windowSeconds: 60 } }), {
      config: { maxBodyBytes: 1_048_576, version: 'test', trustProxy: true },
    });
    const proxy = '10.0.0.2';
    expect((await failing(app, proxy, '198.51.100.9')).status).toBe(401);
    await expectRateLimited(await failing(app, proxy, '198.51.100.9'));
    // A client-made left entry cannot make a new key.
    await expectRateLimited(await failing(app, proxy, '192.0.2.77, 198.51.100.9'));
    expect((await failing(app, proxy, '198.51.100.10')).status).toBe(401);
  });

  it('falls back to the socket address on a bad header', async () => {
    const app = makeApp(t, limitsWith({ authFailure: { max: 1, windowSeconds: 60 } }), {
      config: { maxBodyBytes: 1_048_576, version: 'test', trustProxy: true },
    });
    expect((await failing(app, '203.0.113.30', 'garbage')).status).toBe(401);
    await expectRateLimited(await failing(app, '203.0.113.30', 'other garbage'));
  });
});
