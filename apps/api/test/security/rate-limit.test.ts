import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { newGroupToken } from '../../src/auth/token';
import { newId } from '@balance/schema';
import { DEFAULT_LIMITS } from '../../src/config';
import { Hono, type Context } from 'hono';
import {
  createRateLimiter,
  createRateLimits,
  normalizeIp,
  takeAll,
} from '../../src/security/rate-limit';
import { createWorkGate } from '../../src/security/work-gate';
import { CREATOR, groupCreated, memberAdded, openTestDb, type TestDb } from '../db/helpers';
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

  it('gives a token back with refund, never above the capacity', () => {
    const l = createRateLimiter({ budget: { max: 2, windowSeconds: 60 }, maxKeys: 10 });
    expect(l.take('k').allowed).toBe(true);
    expect(l.take('k').allowed).toBe(true);
    expect(l.take('k').allowed).toBe(false);
    l.refund('k');
    expect(l.take('k').allowed).toBe(true);
    expect(l.take('k').allowed).toBe(false);
    l.refund('unknown');
    for (let i = 0; i < 5; i += 1) l.refund('k');
    // A bucket refunded to full is the same as no bucket, so it is not kept.
    expect(l.size()).toBe(0);
    expect(l.take('k').allowed).toBe(true);
    expect(l.take('k').allowed).toBe(true);
    expect(l.take('k').allowed).toBe(false);
  });

  it('takes and gives back a cost of many tokens, with the wait for that cost (M4 review, T1)', () => {
    const l = createRateLimiter({ budget: { max: 100, windowSeconds: 100 }, maxKeys: 10 });
    expect(l.take('k', 60).allowed).toBe(true);
    const refused = l.take('k', 50);
    expect(refused).toEqual({ allowed: false, retryAfterSeconds: 10 });
    expect(l.check('k', 40).allowed).toBe(true);
    l.refund('k', 60);
    expect(l.take('k', 100).allowed).toBe(true);
    // A cost above the capacity never fits; the wait is for a full bucket.
    sec(100);
    expect(l.take('k', 101)).toEqual({ allowed: false, retryAfterSeconds: 1 });
    expect(l.take('k', 100).allowed).toBe(true);
  });

  it('takeAll takes from every bucket or from none', () => {
    const a = createRateLimiter({ budget: { max: 1, windowSeconds: 60 }, maxKeys: 10 });
    const b = createRateLimiter({ budget: { max: 3, windowSeconds: 60 }, maxKeys: 10 });
    expect(
      takeAll([
        [a, 'x'],
        [b, 'y'],
      ]).allowed,
    ).toBe(true);
    // a is empty: b must not lose a token for the refused request, before or after a in the list.
    for (let i = 0; i < 5; i += 1) {
      expect(
        takeAll([
          [a, 'x'],
          [b, 'y'],
        ]).allowed,
      ).toBe(false);
      expect(
        takeAll([
          [b, 'y'],
          [a, 'x'],
        ]).allowed,
      ).toBe(false);
    }
    expect(b.take('y').allowed).toBe(true);
    expect(b.take('y').allowed).toBe(true);
    expect(b.take('y').allowed).toBe(false);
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

  it('R3: fail closed never drops a bucket in use; a new key waits until one refills', () => {
    const l = createRateLimiter({
      budget: { max: 2, windowSeconds: 100 },
      maxKeys: 2,
      failClosed: true,
    });
    l.take('target');
    l.take('target');
    expect(l.take('target').allowed).toBe(false);
    // Filling the map with other keys cannot push the used bucket out.
    expect(l.take('a').allowed).toBe(true);
    expect(l.take('a').allowed).toBe(true);
    const refused = l.take('b');
    expect(refused.allowed).toBe(false);
    expect(l.check('b').allowed).toBe(false);
    // The wait is until the first bucket can be dropped: both are empty, a full refill is 100 s.
    expect(refused.retryAfterSeconds).toBe(100);
    expect(l.size()).toBe(2); // `b` was never stored
    expect(l.take('target').allowed).toBe(false);
    // Known keys keep working while the map is full.
    sec(50);
    expect(l.take('a').allowed).toBe(true);
    // Once a bucket is full again it is dropped, and a new key fits.
    sec(100);
    expect(l.take('b').allowed).toBe(true);
  });

  it('maps addresses to keys', () => {
    expect(normalizeIp('203.0.113.9')).toBe('203.0.113.9');
    expect(normalizeIp('::ffff:203.0.113.9')).toBe('203.0.113.9');
    expect(normalizeIp('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe(normalizeIp('2001:db8:1:2::1'));
  });

  it('keys every IPv6 address by its /56 (Fable review, A5)', () => {
    // The 256 /64 networks of one /56 are one key, so a routed prefix cannot cycle keys.
    expect(normalizeIp('2001:db8:1:200::1')).toBe('2001:db8:1:200::/56');
    expect(normalizeIp('2001:db8:1:2ff:ffff::9')).toBe('2001:db8:1:200::/56');
    expect(normalizeIp('2001:0DB8:0001:02AB::1')).toBe('2001:db8:1:200::/56');
    expect(normalizeIp('2001:db8:1:ff::1')).toBe('2001:db8:1:0::/56');
    expect(normalizeIp('::1')).toBe('0:0:0:0::/56');
    expect(normalizeIp('2001:db8:1:300::1')).not.toBe(normalizeIp('2001:db8:1:200::1'));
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
    // A guess with another token, with no header, or with a bad scheme is refused the same way.
    await expectRateLimited(await app.request(`/v1/groups/${g.id}`, {}, socket('203.0.113.5')));
    sec(60);
    expect((await badGet(app, g.id)).status).toBe(401);
  });

  it('serves a valid token while its IP is over the failed-auth budget (F3)', async () => {
    const app = makeApp(t, limitsWith({ authFailure: { max: 2, windowSeconds: 60 } }));
    const ip = '203.0.113.5';
    const g = await createGroup(app, ip);
    for (let i = 0; i < 2; i += 1) expect((await badGet(app, g.id, ip)).status).toBe(401);
    await expectRateLimited(await badGet(app, g.id, ip));
    // The budget is spent, and every route still serves the member.
    expect((await pull(app, g, ip)).status).toBe(200);
    expect((await push(app, g, [oneMember(g, 'M1')], ip)).status).toBe(200);
    const meta = await app.request(
      `/v1/groups/${g.id}`,
      { headers: { authorization: `Bearer ${g.token}` } },
      socket(ip),
    );
    expect(meta.status).toBe(200);
    // New groups can still be made from this IP: the failed-auth budget does not apply.
    expect((await createGroupRaw(app, ip)).res.status).toBe(201);
    // Serving the valid token did not give the strangers more room, or take any away.
    await expectRateLimited(await badGet(app, g.id, ip));
    sec(60);
    expect((await badGet(app, g.id, ip)).status).toBe(401);
  });

  it('counts a missing header and a token for no group, not a valid token', async () => {
    const app = makeApp(t, limitsWith({ authFailure: { max: 2, windowSeconds: 60 } }));
    const a = await createGroup(app);
    const none = await app.request(`/v1/groups/${a.id}`, {}, socket('203.0.113.6'));
    expect(none.status).toBe(401);
    expect((await pull(app, a, '203.0.113.6')).status).toBe(200);
    expect((await badGet(app, a.id, '203.0.113.6')).status).toBe(401);
    await expectRateLimited(await badGet(app, a.id, '203.0.113.6'));
  });

  it('does not charge a valid token that is sent to another group path', async () => {
    const app = makeApp(t, limitsWith({ authFailure: { max: 1, windowSeconds: 60 } }));
    const a = await createGroup(app);
    const b = await createGroup(app);
    for (let i = 0; i < 3; i += 1) {
      const wrongPath = await app.request(
        `/v1/groups/${a.id}`,
        { headers: { authorization: `Bearer ${b.token}` } },
        socket('203.0.113.6'),
      );
      expect(wrongPath.status).toBe(401);
    }
    // The budget is untouched: one real failure is still allowed.
    expect((await badGet(app, a.id, '203.0.113.6')).status).toBe(401);
  });

  it('closes the check-then-take race: a burst gets exactly the budget (F16)', async () => {
    const app = makeApp(t, limitsWith({ authFailure: { max: 3, windowSeconds: 60 } }));
    const g = await createGroup(app);
    const codes = await Promise.all(
      Array.from({ length: 40 }, async () => (await badGet(app, g.id, '203.0.113.7')).status),
    );
    expect(codes.filter((c) => c === 401)).toHaveLength(3);
    expect(codes.filter((c) => c === 429)).toHaveLength(37);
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

/**
 * Regression of review finding F3 (proof script lockout.mts). Default shipped limits. Every
 * request arrives from the same socket address, as behind Caddy. Before the fix, 20 bad
 * requests of a stranger gave 429 to a member with a valid token and used up group creation
 * for everyone.
 */
describe('F3 regression: a stranger cannot lock out members behind the proxy', () => {
  const caddy = '172.18.0.5';
  const call = (app: ReturnType<typeof makeApp>, path: string, init: RequestInit = {}) =>
    app.request(path, init, socket(caddy));

  const run = async (config: { trustedProxyHops?: number }) => {
    const app = makeApp(t, DEFAULT_LIMITS, {
      config: { maxBodyBytes: 1_048_576, version: 'test', ...config },
    });
    const forwarded = (ip: string) => ({ 'x-forwarded-for': ip });
    const id = newId();
    const token = newGroupToken();
    const created = await call(app, '/v1/groups', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
        ...forwarded('198.51.100.10'),
      },
      body: JSON.stringify({ events: [groupCreated(id), memberAdded(id, 'Ana', CREATOR)] }),
    });
    expect(created.status).toBe(201);
    const memberPull = () =>
      call(app, `/v1/groups/${id}/events`, {
        headers: { authorization: `Bearer ${token}`, ...forwarded('198.51.100.10') },
      });
    expect((await memberPull()).status).toBe(200);
    // A stranger sends well over the failed-auth budget.
    for (let i = 0; i < 25; i += 1) {
      await call(app, `/v1/groups/${newId()}`, {
        headers: { authorization: `Bearer ${newGroupToken()}`, ...forwarded('203.0.113.99') },
      });
    }
    return { app, memberPull, forwarded };
  };

  it('with the Caddy topology (one hop) the member and other users are untouched', async () => {
    const { app, memberPull, forwarded } = await run({ trustedProxyHops: 1 });
    expect((await memberPull()).status).toBe(200);
    // The stranger is limited, alone.
    const stranger = await call(app, `/v1/groups/${newId()}`, {
      headers: { authorization: `Bearer ${newGroupToken()}`, ...forwarded('203.0.113.99') },
    });
    expect(stranger.status).toBe(429);
    // Another user, another address, still gets a plain 401 for a bad token.
    const other = await call(app, `/v1/groups/${newId()}`, {
      headers: { authorization: `Bearer ${newGroupToken()}`, ...forwarded('198.51.100.11') },
    });
    expect(other.status).toBe(401);
  });

  it('even with every user on one shared key (proxy not trusted) a valid token is served', async () => {
    const { app, memberPull } = await run({ trustedProxyHops: 0 });
    expect((await memberPull()).status).toBe(200);
    // Group creation is still possible within its own budget.
    expect((await createGroupRaw(app, caddy)).res.status).toBe(201);
  });
});

describe('group creation budgets across addresses', () => {
  const rawCreate = (app: ReturnType<typeof makeApp>, ip: string, body: string) =>
    app.request(
      '/v1/groups',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${newGroupToken()}` },
        body,
      },
      socket(ip),
    );

  it('shares one instance-wide budget across IPs, used only by stored groups', async () => {
    const app = makeApp(t, limitsWith({ groupCreateGlobal: { max: 2, windowSeconds: 60 } }));
    expect((await createGroupRaw(app, '203.0.113.1')).res.status).toBe(201);
    expect((await createGroupRaw(app, '203.0.113.2')).res.status).toBe(201);
    await expectRateLimited((await createGroupRaw(app, '203.0.113.3')).res);
    sec(30);
    expect((await createGroupRaw(app, '203.0.113.3')).res.status).toBe(201);
  });

  it('does not let garbage from many addresses use up the instance-wide budget', async () => {
    const app = makeApp(t, limitsWith({ groupCreateGlobal: { max: 2, windowSeconds: 3600 } }));
    for (let i = 0; i < 12; i += 1) {
      const res = await rawCreate(app, `203.0.113.${100 + i}`, '{nope');
      expect(res.status).toBe(400);
    }
    expect((await createGroupRaw(app, '203.0.113.1')).res.status).toBe(201);
    expect((await createGroupRaw(app, '203.0.113.2')).res.status).toBe(201);
  });

  it('keeps garbage charged to its own IP', async () => {
    const app = makeApp(t, limitsWith({ groupCreate: { max: 2, windowSeconds: 3600 } }));
    expect((await rawCreate(app, '203.0.113.5', '{nope')).status).toBe(400);
    expect((await rawCreate(app, '203.0.113.5', '{nope')).status).toBe(400);
    await expectRateLimited(await rawCreate(app, '203.0.113.5', '{nope'));
    expect((await createGroupRaw(app, '203.0.113.6')).res.status).toBe(201);
  });

  it('gives both budgets back for a retry of a stored create', async () => {
    const limits = limitsWith({
      groupCreate: { max: 2, windowSeconds: 3600 },
      groupCreateGlobal: { max: 2, windowSeconds: 3600 },
    });
    const app = makeApp(t, limits);
    const id = newId();
    const token = newGroupToken();
    const body = JSON.stringify({ events: [groupCreated(id), memberAdded(id, 'Ana', CREATOR)] });
    const post = () =>
      app.request(
        '/v1/groups',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body,
        },
        socket('203.0.113.9'),
      );
    expect((await post()).status).toBe(201);
    for (let i = 0; i < 5; i += 1) expect((await post()).status).toBe(201);
    // One create used one of two. The retries used nothing.
    expect((await createGroupRaw(app, '203.0.113.9')).res.status).toBe(201);
    await expectRateLimited((await createGroupRaw(app, '203.0.113.9')).res);
  });
});

describe('event budgets', () => {
  it('a refused IP never uses the group budget (F16)', async () => {
    const app = makeApp(
      t,
      limitsWith({
        pushPerIp: { max: 1, windowSeconds: 60 },
        pushPerGroup: { max: 3, windowSeconds: 60 },
      }),
    );
    const g = await createGroup(app);
    expect((await push(app, g, [oneMember(g, 'M1')], '203.0.113.1')).status).toBe(200);
    for (let i = 0; i < 10; i += 1) {
      await expectRateLimited(await push(app, g, [oneMember(g, `X${i}`)], '203.0.113.1'));
    }
    // The ten refused requests took nothing from the group: two places are left.
    expect((await push(app, g, [oneMember(g, 'M2')], '203.0.113.2')).status).toBe(200);
    expect((await push(app, g, [oneMember(g, 'M3')], '203.0.113.3')).status).toBe(200);
    await expectRateLimited(await push(app, g, [oneMember(g, 'M4')], '203.0.113.4'));
  });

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

  it('is ignored unless TRUSTED_PROXY_HOPS is above 0', async () => {
    const app = makeApp(t, limitsWith({ authFailure: { max: 1, windowSeconds: 60 } }), {
      config: { maxBodyBytes: 1_048_576, version: 'test', trustedProxyHops: 0 },
    });
    expect((await failing(app, '203.0.113.20', '192.0.2.1')).status).toBe(401);
    // A new forwarded address does not help: the socket address is the key.
    await expectRateLimited(await failing(app, '203.0.113.20', '192.0.2.2'));
    // A new socket address does.
    expect((await failing(app, '203.0.113.21', '192.0.2.1')).status).toBe(401);
  });

  it('is used with one trusted hop, and only its last entry counts', async () => {
    const app = makeApp(t, limitsWith({ authFailure: { max: 1, windowSeconds: 60 } }), {
      config: { maxBodyBytes: 1_048_576, version: 'test', trustedProxyHops: 1 },
    });
    const proxy = '10.0.0.2';
    expect((await failing(app, proxy, '198.51.100.9')).status).toBe(401);
    await expectRateLimited(await failing(app, proxy, '198.51.100.9'));
    // A client-made left entry cannot make a new key.
    await expectRateLimited(await failing(app, proxy, '192.0.2.77, 198.51.100.9'));
    expect((await failing(app, proxy, '198.51.100.10')).status).toBe(401);
  });

  it('counts hops from the right: two hops read the second entry from the end', async () => {
    const app = makeApp(t, limitsWith({ authFailure: { max: 1, windowSeconds: 60 } }), {
      config: { maxBodyBytes: 1_048_576, version: 'test', trustedProxyHops: 2 },
    });
    const proxy = '10.0.0.2';
    // client, proxy 1 (added by proxy 2). The client writes the left part freely.
    expect((await failing(app, proxy, '198.51.100.9, 10.0.0.9')).status).toBe(401);
    await expectRateLimited(await failing(app, proxy, '192.0.2.5, 198.51.100.9, 10.0.0.9'));
    expect((await failing(app, proxy, '198.51.100.10, 10.0.0.9')).status).toBe(401);
    // Fewer entries than hops: the socket address is the key.
    expect((await failing(app, proxy, '198.51.100.11')).status).toBe(401);
    await expectRateLimited(await failing(app, proxy, '198.51.100.12'));
  });

  it('falls back to the socket address on a bad header', async () => {
    const app = makeApp(t, limitsWith({ authFailure: { max: 1, windowSeconds: 60 } }), {
      config: { maxBodyBytes: 1_048_576, version: 'test', trustedProxyHops: 1 },
    });
    expect((await failing(app, '203.0.113.30', 'garbage')).status).toBe(401);
    await expectRateLimited(await failing(app, '203.0.113.30', 'other garbage'));
  });
});

describe('PIN work (R1)', () => {
  /** Runs `body` with a real Hono context of one request from `ip`. */
  async function withContext<T>(ip: string, body: (c: Context) => T): Promise<T> {
    let out: T | undefined;
    const app = new Hono();
    app.get('/x', (c) => {
      out = body(c);
      return c.text('ok');
    });
    await app.request('/x', {}, socket(ip));
    return out as T;
  }

  it('a right PIN gives back only the wrong-PIN tokens, never the check tokens', async () => {
    const rate = createRateLimits({
      limits: {
        ...DEFAULT_LIMITS.rate,
        pinCheckPerIp: { max: 3, windowSeconds: 900 },
        pinCheckPerGroup: { max: 100, windowSeconds: 900 },
        pinAttemptPerIp: { max: 1, windowSeconds: 900 },
      },
      trustedProxyHops: 0,
    });
    for (let i = 0; i < 3; i += 1) {
      const hold = await withContext('203.0.113.1', (c) => rate.reservePinWork(c, 'g', 'verify'));
      expect(hold).not.toBeInstanceOf(Response);
      if (!(hold instanceof Response)) hold.settle(true);
    }
    const fourth = await withContext('203.0.113.1', (c) => rate.reservePinWork(c, 'g', 'verify'));
    expect(fourth).toBeInstanceOf(Response);
    expect((fourth as Response).status).toBe(429);
  });

  it('caps hash runs at once and refuses over the wait queue before any budget is used', async () => {
    const rate = createRateLimits({
      limits: {
        ...DEFAULT_LIMITS.rate,
        pinHashSlots: { running: 1, queued: 1 },
        pinCheckPerIp: { max: 2, windowSeconds: 900 },
      },
      trustedProxyHops: 0,
    });
    const ip = '203.0.113.2';
    const first = await withContext(ip, (c) => rate.reservePinWork(c, 'g', 'hash'));
    const second = await withContext(ip, (c) => rate.reservePinWork(c, 'g', 'hash'));
    const third = await withContext(ip, (c) => rate.reservePinWork(c, 'g', 'hash'));
    if (first instanceof Response || second instanceof Response) throw new Error('refused');
    expect(third).toBeInstanceOf(Response);
    expect((third as Response).status).toBe(429);
    expect((third as Response).headers.get('retry-after')).toBe('1');
    let secondRan = false;
    void second.ready.then(() => {
      secondRan = true;
    });
    await Promise.resolve();
    expect(secondRan).toBe(false);
    first.settle(false);
    await second.ready;
    expect(secondRan).toBe(true);
    second.settle(false);
    // The refused third request used no check token: the budget of 2 is now spent by the two
    // that ran, so the next one is refused by the budget, not before.
    const fourth = await withContext(ip, (c) => rate.reservePinWork(c, 'g', 'hash'));
    expect((fourth as Response).status).toBe(429);
    expect(Number((fourth as Response).headers.get('retry-after'))).toBeGreaterThan(1);
  });

  it('work gate: running and waiting never pass their caps, a waiter that leaves frees its place', async () => {
    const gate = createWorkGate({ running: 2, queued: 1 });
    const a = gate.enter();
    const b = gate.enter();
    const c = gate.enter();
    expect(gate.enter()).toBeNull();
    expect(gate.running()).toBe(2);
    expect(gate.waiting()).toBe(1);
    c?.release();
    expect(gate.waiting()).toBe(0);
    const d = gate.enter();
    a?.release();
    a?.release(); // a second release changes nothing
    await d?.ready;
    expect(gate.running()).toBe(2);
    b?.release();
    d?.release();
    expect(gate.running()).toBe(0);
  });
});
