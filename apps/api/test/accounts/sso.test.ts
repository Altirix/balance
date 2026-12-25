import { randomInt } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  AccountResponse,
  InstanceResponse,
  PasskeyOptionsResponse,
  RECOVERY_CODE_ALPHABET,
  RECOVERY_CODE_LENGTH,
  SsoStartResponse,
} from '@balance/schema';
import type { Hono } from 'hono';
import type { SsoConfig } from '../../src/accounts/sso/config';
import { ssoSetup } from '../../src/accounts/sso/setup';
import { newGroupToken } from '../../src/auth/token';
import { applySsoOnly } from '../../src/db/accounts';
import { findSession } from '../../src/db/accounts';
import { hashGroupToken } from '../../src/auth/token';
import { openTestDb, type TestDb } from '../db/helpers';
import { makeApp, socket } from '../security/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import { FakeOidcProvider } from './fake-oidc';
import { FakePasskey } from './fake-passkey';

/**
 * SSO sign-in (D57) against a Kanidm-shaped provider. Each test plays one person in one browser:
 * the start answer sets the browser cookie, the provider sends the browser to the callback with
 * that cookie, and the callback sends it on to `/account?sso=<result>`.
 */

const IP = '198.51.100.9';
const ORIGIN = 'https://balance.example.org';
const RP_ID = 'balance.example.org';
const ANA = { sub: '5e3c0b2a-ana' };
const BEN = { sub: '9f1d4c7e-ben' };

const provider = new FakeOidcProvider();
let t: TestDb;
let clock: number;

beforeAll(() => provider.start());
afterAll(() => provider.stop());

beforeEach(async () => {
  t = await openTestDb();
  clock = Date.parse('2026-12-17T10:00:00Z');
  provider.fault = {};
});

function ssoConfig(change: Partial<SsoConfig> = {}): SsoConfig {
  return {
    issuer: provider.issuer,
    clientId: provider.clientId,
    clientSecret: provider.clientSecret,
    name: 'Kanidm',
    only: false,
    allowedGroups: [],
    sessionDays: 30,
    allowHttp: true,
    ...change,
  };
}

function serverWith(change: Partial<SsoConfig> = {}): Hono {
  return makeApp(t, PERMISSIVE_TEST_LIMITS, {
    passkey: { origin: ORIGIN, rpId: RP_ID },
    sso: ssoSetup(ssoConfig(change), ORIGIN),
    now: () => clock,
  });
}

const sessionHeader = (session: string) => ({ 'x-account-session': session });

/** One browser on one server: it keeps the SSO cookie between the start and the callback. */
class Browser {
  cookie: string | null = null;
  constructor(readonly app: Hono) {}

  post(path: string, body: unknown = {}, headers: Record<string, string> = {}) {
    return this.app.request(
      `/v1${path}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      },
      socket(IP),
    );
  }

  get(path: string, headers: Record<string, string> = {}) {
    return this.app.request(`/v1${path}`, { headers }, socket(IP));
  }

  /** Starts a sign-in (or a link, with a session) and returns the provider's sign-in page. */
  async start(session: string, link = false, existingOnly = false): Promise<string> {
    const res = link
      ? await this.post('/accounts/me/sso/start', {}, sessionHeader(session))
      : await this.post('/accounts/sso/start', {
          session,
          ...(existingOnly ? { existing_only: true } : {}),
        });
    expect(res.status).toBe(200);
    const cookie = /__Host-balance-sso=([^;]+)/.exec(res.headers.get('set-cookie') ?? '');
    this.cookie = cookie?.[1] ?? null;
    return SsoStartResponse.parse(await res.json()).url;
  }

  /** Follows the provider back to the callback; returns the result the app is sent. */
  async callback(back: URL): Promise<string | null> {
    expect(back.origin).toBe(ORIGIN);
    const headers: Record<string, string> =
      this.cookie === null ? {} : { cookie: `__Host-balance-sso=${this.cookie}` };
    const res = await this.app.request(`${back.pathname}${back.search}`, { headers }, socket(IP));
    expect(res.status).toBe(303);
    const to = new URL(res.headers.get('location') ?? '', ORIGIN);
    expect(to.pathname).toBe('/account');
    return to.searchParams.get('sso');
  }

  /** A whole sign-in as `user`: a new session, the provider, the callback. */
  async signIn(user: { sub: string; groups?: string[] }) {
    const session = newGroupToken();
    const result = await this.callback(provider.approve(await this.start(session), user));
    return { session, result };
  }

  async me(session: string) {
    const res = await this.get('/accounts/me', sessionHeader(session));
    return { status: res.status, body: res.ok ? AccountResponse.parse(await res.json()) : null };
  }
}

const recoveryCode = () =>
  Array.from(
    { length: RECOVERY_CODE_LENGTH },
    () => RECOVERY_CODE_ALPHABET[randomInt(RECOVERY_CODE_ALPHABET.length)],
  ).join('');

/** Makes an account with an app passkey, as before SSO. */
async function passkeyAccount(b: Browser) {
  const passkey = new FakePasskey({ origin: ORIGIN, rpId: RP_ID });
  const optsRes = await b.post('/accounts/options/create', { name: 'Ana' });
  const opts = PasskeyOptionsResponse.parse(await optsRes.json());
  const session = newGroupToken();
  const recovery = recoveryCode();
  const res = await b.post('/accounts', {
    challenge_id: opts.challenge_id,
    answer: passkey.register(opts.options),
    label: 'Phone',
    session,
    recovery_code: recovery,
  });
  expect(res.status).toBe(200);
  return {
    passkey,
    session,
    recovery,
    accountId: AccountResponse.parse(await res.json()).account_id,
  };
}

/** Signs in with an app passkey; returns the response. */
async function passkeySignIn(b: Browser, passkey: FakePasskey, session = newGroupToken()) {
  const opts = PasskeyOptionsResponse.parse(
    await (await b.post('/accounts/options/sign-in')).json(),
  );
  return b.post('/accounts/sign-in', {
    challenge_id: opts.challenge_id,
    answer: passkey.signIn(opts.options),
    session,
  });
}

describe('SSO sign-in (D57)', () => {
  it('names the provider in the instance settings', async () => {
    const b = new Browser(serverWith());
    const info = InstanceResponse.parse(await (await b.get('/instance')).json());
    expect(info.sso).toEqual({ name: 'Kanidm', only: false });
    const off = makeApp(t, PERMISSIVE_TEST_LIMITS, { passkey: { origin: ORIGIN, rpId: RP_ID } });
    const plain = InstanceResponse.parse(await (await off.request('/v1/instance')).json());
    expect(plain.sso).toBeUndefined();
  });

  it('makes an account on the first sign-in and opens the same one the next time', async () => {
    const b = new Browser(serverWith());
    const first = await b.signIn(ANA);
    expect(first.result).toBe('created');
    const me = await b.me(first.session);
    expect(me.body).toMatchObject({
      passkeys: [],
      recovery: false,
      link_only: false,
      sso: { linked_on: '2026-12-17', last_used_on: '2026-12-17' },
    });

    const second = await new Browser(b.app).signIn(ANA);
    expect(second.result).toBe('signed_in');
    expect((await b.me(second.session)).body?.account_id).toBe(me.body?.account_id);

    const other = await new Browser(b.app).signIn(BEN);
    expect((await b.me(other.session)).body?.account_id).not.toBe(me.body?.account_id);
  });

  it('asks the provider for the code flow with PKCE, a state and a nonce, and only openid', async () => {
    const b = new Browser(serverWith());
    const page = new URL(await b.start(newGroupToken()));
    const p = page.searchParams;
    expect(p.get('scope')).toBe('openid');
    expect(p.get('code_challenge_method')).toBe('S256');
    expect(p.get('state')?.length).toBeGreaterThanOrEqual(22);
    expect(p.get('nonce')?.length).toBeGreaterThanOrEqual(22);
    expect(p.get('redirect_uri')).toBe(`${ORIGIN}/v1/accounts/sso/callback`);
  });

  it('makes no account when asked for an existing one only, and opens the one there is', async () => {
    const b = new Browser(serverWith());
    const go = async () => {
      const session = newGroupToken();
      const back = provider.approve(await b.start(session, false, true), ANA);
      return { session, result: await b.callback(back) };
    };
    const none = await go();
    expect(none.result).toBe('no_account');
    expect((await b.me(none.session)).status).toBe(401);
    // Nothing was made: the next plain sign-in is the one that makes the account.
    expect((await b.signIn(ANA)).result).toBe('created');
    const known = await go();
    expect(known.result).toBe('signed_in');
    expect((await b.me(known.session)).status).toBe(200);
  });

  it('refuses a callback from a browser that did not start the sign-in', async () => {
    const app = serverWith();
    const attacker = new Browser(app);
    const session = newGroupToken();
    const back = provider.approve(await attacker.start(session), ANA);
    // The link reaches someone else's browser, which has no cookie of this sign-in.
    const victim = new Browser(app);
    expect(await victim.callback(back)).toBe('failed');
    expect((await attacker.me(session)).status).toBe(401);
  });

  it('uses a sign-in once, and not after it ran out', async () => {
    const b = new Browser(serverWith());
    const session = newGroupToken();
    const back = provider.approve(await b.start(session), ANA);
    expect(await b.callback(back)).toBe('created');
    expect(await b.callback(back)).toBe('expired');

    const late = provider.approve(await b.start(newGroupToken()), ANA);
    clock += 601_000;
    expect(await b.callback(late)).toBe('expired');
  });

  it.each([
    ['another issuer', { issuer: 'https://idm.evil.example/oauth2/openid/balance' }],
    ['another client', { audience: 'nextcloud' }],
    ['another nonce', { nonce: 'replayed-nonce' }],
    ['an expired token', { expiresIn: -600 }],
    ['a key the provider does not publish', { foreignKey: true }],
  ])('refuses an ID token with %s, and makes no account', async (_, fault) => {
    const b = new Browser(serverWith());
    provider.fault = fault;
    const { session, result } = await b.signIn(ANA);
    expect(result).toBe('failed');
    expect((await b.me(session)).status).toBe(401);
  });

  it('says cancelled when the person says no at the provider', async () => {
    const b = new Browser(serverWith());
    const session = newGroupToken();
    expect(await b.callback(provider.deny(await b.start(session)))).toBe('cancelled');
    expect((await b.me(session)).status).toBe(401);
  });

  it('lets in only the groups the operator lists, when it lists any', async () => {
    const app = serverWith({ allowedGroups: ['balance_users@idm.example.org'] });
    const page = new URL(await new Browser(app).start(newGroupToken()));
    expect(page.searchParams.get('scope')).toBe('openid groups');
    const outsider = await new Browser(app).signIn({ ...BEN, groups: ['staff@idm.example.org'] });
    expect(outsider.result).toBe('not_allowed');
    const member = await new Browser(app).signIn({
      ...ANA,
      groups: ['balance_users@idm.example.org'],
    });
    expect(member.result).toBe('created');
  });

  it('answers 503 when the provider cannot be reached', async () => {
    const app = makeApp(t, PERMISSIVE_TEST_LIMITS, {
      passkey: { origin: ORIGIN, rpId: RP_ID },
      sso: ssoSetup(ssoConfig({ issuer: 'http://127.0.0.1:9/oauth2/openid/balance' }), ORIGIN),
    });
    const res = await new Browser(app).post('/accounts/sso/start', { session: newGroupToken() });
    expect(res.status).toBe(503);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('ends an SSO session after SSO_SESSION_DAYS, so the provider is asked again', async () => {
    const b = new Browser(serverWith({ sessionDays: 7 }));
    const { session } = await b.signIn(ANA);
    clock += 7 * 86_400_000;
    expect((await b.me(session)).status).toBe(200);
    clock += 86_400_000;
    expect((await b.me(session)).status).toBe(401);
  });
});

describe('moving an app passkey account to SSO (D57)', () => {
  it('links SSO to an account, which then signs in either way', async () => {
    const b = new Browser(serverWith());
    const a = await passkeyAccount(b);
    const back = provider.approve(await b.start(a.session, true), ANA);
    expect(await b.callback(back)).toBe('linked');
    const viaSso = await new Browser(b.app).signIn(ANA);
    expect(viaSso.result).toBe('signed_in');
    expect((await b.me(viaSso.session)).body?.account_id).toBe(a.accountId);
    expect((await passkeySignIn(b, a.passkey)).status).toBe(200);
  });

  it('refuses to link an SSO identity that another account has', async () => {
    const b = new Browser(serverWith());
    await b.signIn(ANA);
    const a = await passkeyAccount(b);
    const back = provider.approve(await b.start(a.session, true), ANA);
    expect(await b.callback(back)).toBe('in_use');
    expect((await b.me(a.session)).body?.sso).toBeNull();
  });

  it('moves to SSO only: passkeys and the recovery code go, the account stays', async () => {
    const b = new Browser(serverWith());
    const a = await passkeyAccount(b);
    // Not linked yet: refused, nothing removed.
    expect((await b.post('/accounts/me/sso/move', {}, sessionHeader(a.session))).status).toBe(409);
    await b.callback(provider.approve(await b.start(a.session, true), ANA));

    const moved = await b.post('/accounts/me/sso/move', {}, sessionHeader(a.session));
    expect(moved.status).toBe(200);
    expect(AccountResponse.parse(await moved.json())).toMatchObject({
      account_id: a.accountId,
      passkeys: [],
      recovery: false,
    });
    // This device stays signed in; the old passkey and recovery code no longer sign in.
    expect((await b.me(a.session)).status).toBe(200);
    expect((await passkeySignIn(b, a.passkey)).status).toBe(403);
    const recover = await b.post('/accounts/recover', {
      recovery_code: a.recovery,
      new_recovery_code: recoveryCode(),
      session: newGroupToken(),
    });
    expect(recover.status).toBe(403);
    // The provider still signs in to the same account.
    const again = await new Browser(b.app).signIn(ANA);
    expect((await b.me(again.session)).body?.account_id).toBe(a.accountId);
  });

  it('unlinks only while a passkey is left', async () => {
    const b = new Browser(serverWith());
    const a = await passkeyAccount(b);
    await b.callback(provider.approve(await b.start(a.session, true), ANA));
    expect((await b.post('/accounts/me/sso/unlink', {}, sessionHeader(a.session))).status).toBe(
      200,
    );

    const sso = await new Browser(b.app).signIn(BEN);
    const unlink = await b.post('/accounts/me/sso/unlink', {}, sessionHeader(sso.session));
    expect(unlink.status).toBe(409);
    expect((await b.me(sso.session)).body?.sso).not.toBeNull();
  });
});

describe('SSO only (D57, SSO_ONLY=true)', () => {
  it('makes new accounts through SSO only, and closes device codes', async () => {
    const b = new Browser(serverWith({ only: true }));
    expect((await b.post('/accounts/options/create', {})).status).toBe(403);
    expect(
      (
        await b.post('/accounts/device-code', {
          code: 'ABCDEFGH',
          secret: newGroupToken(),
          label: 'x',
        })
      ).status,
    ).toBe(403);
    expect((await b.signIn(ANA)).result).toBe('created');
  });

  it('keeps an old passkey account, but its passkey only opens the way to link it', async () => {
    const app = serverWith();
    const b = new Browser(app);
    const a = await passkeyAccount(b);
    // The operator turns SSO_ONLY on and restarts.
    expect(await applySsoOnly(t.db, '2027-01-16')).toBe(1);
    const only = new Browser(serverWith({ only: true }));

    const me = await only.me(a.session);
    expect(me.body?.link_only).toBe(true);
    expect(await findSession(t.db, hashGroupToken(a.session))).toBeNull();
    const add = await only.post('/accounts/me/options/passkey', {}, sessionHeader(a.session));
    expect(add.status).toBe(403);
    // A new passkey sign-in is link-only too.
    const fresh = newGroupToken();
    expect((await passkeySignIn(only, a.passkey, fresh)).status).toBe(200);
    expect((await only.me(fresh)).body?.link_only).toBe(true);

    await only.callback(provider.approve(await only.start(a.session, true), ANA));
    expect((await only.me(a.session)).body?.link_only).toBe(false);
    expect(await findSession(t.db, hashGroupToken(a.session))).toBe(a.accountId);
    // Linked now: the passkey no longer signs in on this server, the provider does.
    expect((await passkeySignIn(only, a.passkey)).status).toBe(403);
    expect((await only.post('/accounts/me/sso/unlink', {}, sessionHeader(a.session))).status).toBe(
      403,
    );
  });

  it('ends the lasting sessions of a linked account, whenever it was linked', async () => {
    const both = new Browser(serverWith({ sessionDays: 7 }));
    const only = new Browser(serverWith({ only: true, sessionDays: 7 }));
    const link = async (b: Browser, session: string, user: { sub: string }) =>
      b.callback(provider.approve(await b.start(session, true), user));
    const before = await passkeyAccount(both);
    const after = await passkeyAccount(both);
    expect(await link(both, before.session, ANA)).toBe('linked');
    // The operator turns SSO_ONLY on and restarts.
    await applySsoOnly(t.db, '2026-12-24');
    expect(await link(only, after.session, BEN)).toBe('linked');
    const statuses = async () => [
      (await only.me(before.session)).status,
      (await only.me(after.session)).status,
    ];
    clock += 7 * 86_400_000;
    expect(await statuses()).toEqual([200, 200]);
    clock += 86_400_000;
    expect(await statuses()).toEqual([401, 401]);
  });

  it('leaves lasting sessions alone where passkeys sign in too', async () => {
    const b = new Browser(serverWith({ sessionDays: 7 }));
    const a = await passkeyAccount(b);
    await b.callback(provider.approve(await b.start(a.session, true), ANA));
    expect(await applySsoOnly(t.db, null)).toBe(0);
    clock += 30 * 86_400_000;
    expect((await b.me(a.session)).status).toBe(200);
  });
});
