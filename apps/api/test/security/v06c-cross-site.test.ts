import { beforeAll, describe, expect, it } from 'vitest';
import { newId } from '@balance/schema';
import type { Hono } from 'hono';
import { newGroupToken } from '../../src/auth/token';
import { openTestDb, type TestDb } from '../db/helpers';
import { createGroup, limitsWith, makeApp, socket } from './helpers';

/**
 * Requests that a page on another site can send without a preflight (Fable review, A6): a form
 * post, or `fetch` with `no-cors` and a `text/plain` body.
 */

const ORIGIN = 'https://balance.example.org';

let t: TestDb;
let app: Hono;
beforeAll(async () => {
  t = await openTestDb();
  app = makeApp(t, limitsWith(), { passkey: { origin: ORIGIN, rpId: 'balance.example.org' } });
});

const SIGN_IN_OPTIONS = '/v1/accounts/options/sign-in';

function send(path: string, headers: Record<string, string>, method = 'POST', body = '{}') {
  return app.request(
    path,
    { method, headers, ...(method === 'GET' ? {} : { body }) },
    socket('198.51.100.1'),
  );
}

const json = { 'content-type': 'application/json' };

async function expectForbidden(res: Response): Promise<void> {
  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({
    error: { code: 'cors_forbidden', message: 'Cross-origin access is not allowed.' },
  });
}

describe('requests from another site', () => {
  it('refuses a POST that the browser marks as cross-site or same-site', async () => {
    for (const site of ['cross-site', 'same-site']) {
      await expectForbidden(await send(SIGN_IN_OPTIONS, { ...json, 'sec-fetch-site': site }));
    }
    const form = { 'content-type': 'text/plain', 'sec-fetch-site': 'cross-site' };
    await expectForbidden(
      await send('/v1/accounts/sso/start', { ...form, origin: 'https://evil.example' }),
    );
  });

  it('refuses a POST from another origin when the browser sends no Sec-Fetch-Site', async () => {
    await expectForbidden(await send(SIGN_IN_OPTIONS, { ...json, origin: 'https://evil.example' }));
    await expectForbidden(await send(SIGN_IN_OPTIONS, { ...json, origin: 'null' }));
    const own = await send(SIGN_IN_OPTIONS, { ...json, origin: ORIGIN });
    expect(own.status).toBe(200);
  });

  it('lets the own site, a typed address, and other clients through', async () => {
    const same = { ...json, origin: ORIGIN, 'sec-fetch-site': 'same-origin' };
    expect((await send(SIGN_IN_OPTIONS, same)).status).toBe(200);
    expect((await send(SIGN_IN_OPTIONS, { ...json, 'sec-fetch-site': 'none' })).status).toBe(200);
    expect((await send(SIGN_IN_OPTIONS, json)).status).toBe(200);
    // A read is never refused: no CORS header lets the other site see the answer.
    const read = await send('/v1/healthz', { 'sec-fetch-site': 'cross-site' }, 'GET');
    expect(read.status).toBe(200);
  });
});

describe('JSON bodies', () => {
  it('answers 415 to a body that is not sent as application/json', async () => {
    const plain = { 'content-type': 'text/plain' };
    for (const res of [
      await send(SIGN_IN_OPTIONS, plain),
      await send(SIGN_IN_OPTIONS, {}),
      await send('/v1/groups', { ...plain, authorization: `Bearer ${newGroupToken()}` }),
    ]) {
      expect(res.status).toBe(415);
      expect(await res.json()).toEqual({
        error: { code: 'unsupported_media_type', message: 'Send the body as application/json.' },
      });
    }
    const g = await createGroup(app);
    const action = await send(`/v1/groups/${g.id}/members/${newId()}/reset`, {
      ...plain,
      authorization: `Bearer ${g.token}`,
    });
    expect(action.status).toBe(415);
  });

  it('takes application/json with a charset', async () => {
    const res = await send(SIGN_IN_OPTIONS, { 'content-type': 'application/json; charset=utf-8' });
    expect(res.status).toBe(200);
  });
});
