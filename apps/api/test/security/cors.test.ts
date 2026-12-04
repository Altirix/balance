import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { newGroupToken } from '../../src/auth/token';
import { openTestDb, type TestDb } from '../db/helpers';
import { createGroup, createGroupRaw, limitsWith, makeApp, pull, socket } from './helpers';

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(async () => {
  await t.client.close();
});

const preflight = (app: ReturnType<typeof makeApp>, origin: string) =>
  app.request('/v1/groups', {
    method: 'OPTIONS',
    headers: {
      origin,
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization,content-type',
    },
  });

describe('CORS', () => {
  it('refuses a preflight from another origin by default', async () => {
    const app = makeApp(t, limitsWith());
    const res = await preflight(app, 'https://evil.example');
    expect(res.status).toBe(403);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    expect(res.headers.get('access-control-allow-methods')).toBeNull();
    expect(await res.json()).toEqual({
      error: { code: 'cors_forbidden', message: 'Cross-origin access is not allowed.' },
    });
  });

  it('sends no CORS header on normal responses by default', async () => {
    const app = makeApp(t, limitsWith());
    const g = await createGroup(app);
    const res = await app.request(
      `/v1/groups/${g.id}/events`,
      { headers: { authorization: `Bearer ${g.token}`, origin: 'https://evil.example' } },
      socket('198.51.100.1'),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('allows only listed origins, never a wildcard', async () => {
    const app = makeApp(t, limitsWith(), {
      config: {
        maxBodyBytes: 1_048_576,
        version: 'test',
        corsAllowedOrigins: ['https://app.example'],
      },
    });
    const ok = await preflight(app, 'https://app.example');
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://app.example');
    expect(ok.headers.get('access-control-allow-credentials')).toBeNull();
    expect(ok.headers.get('access-control-allow-headers')).toContain('Authorization');
    expect((await preflight(app, 'https://other.example')).status).toBe(403);
    expect((await preflight(app, 'https://app.example.evil.example')).status).toBe(403);
    const g = await createGroup(app);
    const res = await app.request(
      `/v1/groups/${g.id}/events`,
      { headers: { authorization: `Bearer ${g.token}`, origin: 'https://app.example' } },
      socket('198.51.100.1'),
    );
    expect(res.headers.get('access-control-allow-origin')).toBe('https://app.example');
    expect(res.headers.get('vary')).toContain('Origin');
  });
});

describe('logging', () => {
  it('never writes an IP or a token to any log output', async () => {
    const ip = '203.0.113.77';
    const forwarded = '198.51.100.123';
    const unhandled: Error[] = [];
    const seen: string[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
        seen.push(args.map(String).join(' '));
      }),
    );
    const out = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
      seen.push(String(chunk));
      return true;
    });
    const err = vi.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
      seen.push(String(chunk));
      return true;
    });
    try {
      const app = makeApp(
        t,
        limitsWith({
          authFailure: { max: 2, windowSeconds: 60 },
          groupCreate: { max: 1, windowSeconds: 60 },
        }),
        {
          config: { maxBodyBytes: 1_048_576, version: 'test', trustProxy: true },
          onUnhandledError: (e) => unhandled.push(e),
        },
      );
      const guess = newGroupToken();
      const { group } = await createGroupRaw(app, ip);
      const second = await createGroupRaw(app, ip);
      expect(second.res.status).toBe(201);
      const bodies: string[] = [];
      for (let i = 0; i < 4; i += 1) {
        const res = await app.request(
          `/v1/groups/${group.id}`,
          {
            headers: {
              authorization: `Bearer ${i === 0 ? guess : newGroupToken()}`,
              'x-forwarded-for': forwarded,
            },
          },
          socket(ip),
        );
        bodies.push(await res.text(), JSON.stringify([...res.headers]));
      }
      await pull(app, group, ip);
      const text = [...seen, ...bodies].join('\n');
      expect(unhandled).toEqual([]);
      for (const secret of [ip, forwarded, guess, group.token]) expect(text).not.toContain(secret);
      expect(bodies.join('')).not.toContain('429 ' + ip);
      expect(seen).toEqual([]);
    } finally {
      for (const s of spies) s.mockRestore();
      out.mockRestore();
      err.mockRestore();
    }
  });
});
