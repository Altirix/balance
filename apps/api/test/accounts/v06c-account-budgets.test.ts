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
import type { LimitsConfig } from '../../src/config';
import { newGroupToken } from '../../src/auth/token';
import { openTestDb, type TestDb } from '../db/helpers';
import { expectRateLimited, limitsWith, makeApp, socket } from '../security/helpers';
import { FakePasskey } from './fake-passkey';

/** Budgets of the account routes (Fable review, A4 and A5). */

const IP = '198.51.100.7';
const ORIGIN = 'https://balance.example.org';
const RP_ID = 'balance.example.org';

let t: TestDb;
let app: Hono;

beforeEach(async () => {
  t = await openTestDb();
});

const useLimits = (rate: Partial<LimitsConfig['rate']>) => {
  app = makeApp(t, limitsWith(rate), { passkey: { origin: ORIGIN, rpId: RP_ID } });
};

const code = (length: number) =>
  Array.from(
    { length },
    () => RECOVERY_CODE_ALPHABET[randomInt(RECOVERY_CODE_ALPHABET.length)],
  ).join('');

function post(path: string, body: unknown, headers: Record<string, string> = {}, ip = IP) {
  return app.request(
    `/v1${path}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    },
    socket(ip),
  );
}

const signedIn = (session: string) => ({ 'x-account-session': session });

/** Makes an account through the API; returns the response and its session. */
async function newAccount(ip = IP): Promise<{ res: Response; session: string }> {
  const passkey = new FakePasskey({ origin: ORIGIN, rpId: RP_ID });
  const opts = PasskeyOptionsResponse.parse(
    await (await post('/accounts/options/create', {}, {}, ip)).json(),
  );
  const session = newGroupToken();
  const res = await post(
    '/accounts',
    {
      challenge_id: opts.challenge_id,
      answer: passkey.register(opts.options),
      label: 'Phone',
      session,
      recovery_code: code(RECOVERY_CODE_LENGTH),
    },
    {},
    ip,
  );
  return { res, session };
}

async function account(ip = IP): Promise<string> {
  const { res, session } = await newAccount(ip);
  expect(res.status).toBe(200);
  AccountResponse.parse(await res.json());
  return session;
}

describe('account budgets', () => {
  it('limits the requests of a signed-in account (A4)', async () => {
    useLimits({ accountSessionPerAccount: { max: 3, windowSeconds: 900 } });
    const session = await account();
    for (let i = 0; i < 3; i++) {
      expect((await post('/accounts/me/pair', { code: code(8) }, signedIn(session))).status).toBe(
        200,
      );
    }
    await expectRateLimited(await post('/accounts/me/pair', { code: code(8) }, signedIn(session)));
    await expectRateLimited(
      await app.request('/v1/accounts/me', { headers: signedIn(session) }, socket('203.0.113.9')),
    );
  });

  it('limits the signed-in requests of one IP across accounts (A4)', async () => {
    useLimits({ accountSessionPerIp: { max: 2, windowSeconds: 900 } });
    const first = await account();
    const second = await account();
    expect((await post('/accounts/me/sign-out', {}, signedIn(first))).status).toBe(200);
    const peek = await post('/accounts/me/device-code/peek', { code: code(8) }, signedIn(second));
    expect(peek.status).toBe(403);
    await expectRateLimited(
      await post('/accounts/me/device-code/peek', { code: code(8) }, signedIn(second)),
    );
  });

  it('stops answering sign-in code guesses once the failed-auth budget is spent (A4)', async () => {
    useLimits({ authFailure: { max: 1, windowSeconds: 900 } });
    const owner = await account('203.0.113.50');
    const live = code(SIGN_IN_CODE_LENGTH);
    const minted = await post('/accounts/me/pair', { code: live }, signedIn(owner), '203.0.113.50');
    expect(minted.status).toBe(200);
    expect((await post('/accounts/pair', { code: code(8), session: newGroupToken() })).status).toBe(
      403,
    );
    // The budget is spent: even the right code gets 429, and so does a device code check.
    await expectRateLimited(await post('/accounts/pair', { code: live, session: newGroupToken() }));
    const session = await account();
    await expectRateLimited(
      await post('/accounts/me/device-code/approve', { code: code(8) }, signedIn(session)),
    );
  });

  it('answers 429, not 403, to a wrong code once the failed-auth budget is spent (A4)', async () => {
    useLimits({ authFailure: { max: 1, windowSeconds: 900 } });
    const recover = () =>
      post('/accounts/recover', {
        recovery_code: code(RECOVERY_CODE_LENGTH),
        new_recovery_code: code(RECOVERY_CODE_LENGTH),
        session: newGroupToken(),
      });
    expect((await recover()).status).toBe(403);
    await expectRateLimited(await recover());
  });

  it('answers a pairing code that is live for another account like any other (A4)', async () => {
    useLimits({});
    const victim = await account();
    const attacker = await account();
    const live = code(SIGN_IN_CODE_LENGTH);
    const mine = await post('/accounts/me/pair', { code: live }, signedIn(victim));
    const theirs = await post('/accounts/me/pair', { code: live }, signedIn(attacker));
    expect(theirs.status).toBe(mine.status);
    expect(await theirs.json()).toEqual(await mine.json());
    // The code stays the victim's: it signs a device in to the victim's account.
    const paired = await post('/accounts/pair', { code: live, session: newGroupToken() });
    const victimId = AccountResponse.parse(
      await (
        await app.request('/v1/accounts/me', { headers: signedIn(victim) }, socket(IP))
      ).json(),
    ).account_id;
    expect(AccountResponse.parse(await paired.json()).account_id).toBe(victimId);
  });

  it('caps stored accounts on the instance, and failed creates do not count (A5)', async () => {
    useLimits({ accountCreateGlobal: { max: 2, windowSeconds: 3600 } });
    // A create whose passkey does not check out uses nothing.
    const opts = PasskeyOptionsResponse.parse(
      await (await post('/accounts/options/create', {})).json(),
    );
    const bad = await post('/accounts', {
      challenge_id: opts.challenge_id,
      answer: { id: 'x', rawId: 'x', type: 'public-key', response: {} },
      label: 'Phone',
      session: newGroupToken(),
      recovery_code: code(RECOVERY_CODE_LENGTH),
    });
    expect(bad.status).toBe(403);
    await account('203.0.113.1');
    await account('203.0.113.2');
    await expectRateLimited((await newAccount('203.0.113.3')).res);
  });
});
