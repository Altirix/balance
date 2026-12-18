import { randomInt } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  AccountResponse,
  PasskeyOptionsResponse,
  RECOVERY_CODE_ALPHABET,
  RECOVERY_CODE_LENGTH,
  SIGN_IN_CODE_LENGTH,
} from '@balance/schema';
import type { Hono } from 'hono';
import { newGroupToken } from '../../src/auth/token';
import { openTestDb, type TestDb } from '../db/helpers';
import { makeApp, socket } from '../security/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import { FakePasskey } from './fake-passkey';

/*
 * A session token is bound to one account. Before 0.6 a sign-in that sent a session token another
 * account already held answered 200 for the new account, spent the one-use code, and left the
 * device signed in to the old account (the insert did nothing on conflict).
 */

const IP = '198.51.100.9';
const ORIGIN = 'https://balance.example.org';
const RP_ID = 'balance.example.org';

let t: TestDb;
let app: Hono;

beforeEach(async () => {
  t = await openTestDb();
  const clock = Date.parse('2026-12-18T10:00:00Z');
  app = makeApp(t, PERMISSIVE_TEST_LIMITS, {
    passkey: { origin: ORIGIN, rpId: RP_ID },
    now: () => clock,
  });
});

const code = (length: number) =>
  Array.from(
    { length },
    () => RECOVERY_CODE_ALPHABET[randomInt(RECOVERY_CODE_ALPHABET.length)],
  ).join('');

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return app.request(
    `/v1${path}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    },
    socket(IP),
  );
}

async function me(session: string): Promise<string | null> {
  const res = await app.request(
    '/v1/accounts/me',
    { headers: { 'x-account-session': session } },
    socket(IP),
  );
  return res.status === 200 ? AccountResponse.parse(await res.json()).account_id : null;
}

async function createAccount(): Promise<{ session: string; recovery: string; accountId: string }> {
  const passkey = new FakePasskey({ origin: ORIGIN, rpId: RP_ID });
  const res = await post('/accounts/options/create', { name: 'Ana' });
  const opts = PasskeyOptionsResponse.parse(await res.json());
  const session = newGroupToken();
  const recovery = code(RECOVERY_CODE_LENGTH);
  const created = await post('/accounts', {
    challenge_id: opts.challenge_id,
    answer: passkey.register(opts.options),
    label: 'Phone',
    session,
    recovery_code: recovery,
  });
  expect(created.status).toBe(200);
  const accountId = AccountResponse.parse(await created.json()).account_id;
  return { session, recovery, accountId };
}

describe('a session token belongs to one account (v0.6)', () => {
  it('refuses a pairing code claimed with the session of another account, and keeps the code', async () => {
    const a = await createAccount();
    const b = await createAccount();
    const pairCode = code(SIGN_IN_CODE_LENGTH);
    await post('/accounts/me/pair', { code: pairCode }, { 'x-account-session': b.session });

    const reused = await post('/accounts/pair', { code: pairCode, session: a.session });

    expect(reused.status).toBe(409);
    expect(await me(a.session)).toBe(a.accountId);
    const fresh = newGroupToken();
    expect((await post('/accounts/pair', { code: pairCode, session: fresh })).status).toBe(200);
    expect(await me(fresh)).toBe(b.accountId);
  });

  it('refuses a recovery with the session of another account, and keeps the code and sessions', async () => {
    const a = await createAccount();
    const b = await createAccount();

    const reused = await post('/accounts/recover', {
      recovery_code: b.recovery,
      new_recovery_code: code(RECOVERY_CODE_LENGTH),
      session: a.session,
    });

    expect(reused.status).toBe(409);
    expect(await me(a.session)).toBe(a.accountId);
    expect(await me(b.session)).toBe(b.accountId);
    const retry = await post('/accounts/recover', {
      recovery_code: b.recovery,
      new_recovery_code: code(RECOVERY_CODE_LENGTH),
      session: newGroupToken(),
    });
    expect(retry.status).toBe(200);
  });

  it('accepts a pairing code with a session that this account holds already', async () => {
    const b = await createAccount();
    const pairCode = code(SIGN_IN_CODE_LENGTH);
    await post('/accounts/me/pair', { code: pairCode }, { 'x-account-session': b.session });

    const again = await post('/accounts/pair', { code: pairCode, session: b.session });

    expect(again.status).toBe(200);
    expect(await me(b.session)).toBe(b.accountId);
  });
});
