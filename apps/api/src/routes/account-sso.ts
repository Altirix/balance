import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod/mini';
import { StartSsoRequest, type SsoResult, type SsoStartResponse } from '@balance/schema';
import { groupsAllowed, SsoError, type SsoChecks } from '../accounts/sso/client';
import { SSO_CALLBACK_PATH } from '../accounts/sso/config';
import type { SsoSetup } from '../accounts/sso/setup';
import { hashGroupToken, tokenHashesEqual } from '../auth/token';
import { AccountRefusal } from '../db/accounts';
import {
  linkSso,
  moveToSsoOnly,
  putSsoFlow,
  ssoSignIn,
  takeSsoFlow,
  unlinkSso,
  type SsoFlow,
} from '../db/account-sso';
import { addDays } from '../local-date';
import type { Kit } from './accounts';

/**
 * SSO routes (D57). A sign-in starts on the device, which makes its session as for every other
 * sign-in; the server keeps the state, nonce and PKCE verifier, and ties the sign-in to this
 * browser with a `__Host-` cookie. The callback checks all of them before it signs in or links,
 * then sends the browser back to `/account?sso=<result>`. No token of the provider is kept.
 */

/** Minutes a person has at the provider before the sign-in runs out. */
const SSO_FLOW_TTL_SECONDS = 600;

/** The cookie that ties a sign-in to the browser that started it (login CSRF). */
const BROWSER_COOKIE = 'balance-sso';
const COOKIE_OPTIONS = {
  prefix: 'host',
  path: '/',
  httpOnly: true,
  secure: true,
  sameSite: 'Lax',
} as const;

/** Where the callback sends the browser. */
const RESULT_PATH = '/account';

const sha256 = (text: string) => new Uint8Array(createHash('sha256').update(text, 'utf8').digest());

/** Maps a failed check at the provider to what the screen says. */
const FAILURES: Record<SsoError['reason'], SsoResult> = {
  cancelled: 'cancelled',
  unavailable: 'unavailable',
  failed: 'failed',
};

/** Maps a refused link to what the screen says. */
const LINK_REFUSALS: Partial<Record<AccountRefusal['reason'], SsoResult>> = {
  sso_in_use: 'in_use',
  sso_linked: 'already_linked',
};

export function ssoRoutes(kit: Kit, sso: SsoSetup): void {
  const { db, routes, gates, on, now, today, later, origin } = kit;
  const { config, client } = sso;

  /** Starts a sign-in or a link: a flow row, the browser cookie, and the provider's address. */
  async function start(c: Context, purpose: Pick<SsoFlow, 'sessionHash' | 'accountId'>) {
    let opened: { url: string; checks: SsoChecks };
    try {
      opened = await client.start();
    } catch {
      return { refuse: 'sso_unavailable' as const };
    }
    const browser = randomBytes(32).toString('base64url');
    const { state, nonce, codeVerifier } = opened.checks;
    const flow = { stateHash: sha256(state), browserHash: sha256(browser), nonce, codeVerifier };
    await putSsoFlow(db, { ...flow, ...purpose }, later(SSO_FLOW_TTL_SECONDS), now());
    setCookie(c, BROWSER_COOKIE, browser, { ...COOKIE_OPTIONS, maxAge: SSO_FLOW_TTL_SECONDS });
    return { body: { url: opened.url } satisfies SsoStartResponse };
  }

  on('/accounts/sso/start', 'ip', StartSsoRequest, ({ body, c }) =>
    start(c, { sessionHash: hashGroupToken(body.session), accountId: null }),
  );

  // A link-only session may link: it is the way out of link-only on an SSO-only server.
  on('/accounts/me/sso/start', 'anySession', z.unknown(), ({ accountId, c }) =>
    start(c, { sessionHash: null, accountId }),
  );

  /** Checks a callback and signs in or links. Never throws for a bad answer: it names it. */
  async function finish(c: Context): Promise<SsoResult> {
    const state = c.req.query('state');
    if (state === undefined || state.length > 512) return 'failed';
    const flow = await takeSsoFlow(db, sha256(state), now());
    if (flow === null) return 'expired';
    const browser = getCookie(c, BROWSER_COOKIE, 'host');
    if (browser === undefined || !tokenHashesEqual(sha256(browser), flow.browserHash)) {
      return 'failed';
    }
    // The address the provider sent the browser to, on the public origin: never the Host header.
    const callback = new URL(`${SSO_CALLBACK_PATH}${new URL(c.req.url).search}`, origin);
    const checks = { state, nonce: flow.nonce, codeVerifier: flow.codeVerifier };
    let identity;
    try {
      identity = await client.finish(callback, checks);
    } catch (err) {
      return err instanceof SsoError ? FAILURES[err.reason] : 'failed';
    }
    if (!groupsAllowed(config.allowedGroups, identity.groups)) return 'not_allowed';
    const date = today();
    if (flow.sessionHash !== null) {
      try {
        const signedIn = await ssoSignIn(db, {
          identityHash: identity.identityHash,
          sessionHash: flow.sessionHash,
          newAccountId: randomUUID(),
          date,
          expiresOn: addDays(date, config.sessionDays),
        });
        return signedIn.created ? 'created' : 'signed_in';
      } catch (err) {
        // The flow's session token is held by another account: refused, nothing changed.
        if (err instanceof AccountRefusal) return 'failed';
        throw err;
      }
    }
    if (flow.accountId === null) return 'failed';
    try {
      await linkSso(db, { accountId: flow.accountId, identityHash: identity.identityHash, date });
      return 'linked';
    } catch (err) {
      if (err instanceof AccountRefusal) return LINK_REFUSALS[err.reason] ?? 'failed';
      throw err;
    }
  }

  routes.get(SSO_CALLBACK_PATH.replace(/^\/v1/, ''), gates.ip, async (c) => {
    const result = await finish(c);
    deleteCookie(c, BROWSER_COOKIE, COOKIE_OPTIONS);
    c.header('Cache-Control', 'no-store');
    c.header('Referrer-Policy', 'no-referrer');
    return c.redirect(`${RESULT_PATH}?sso=${result}`, 303);
  });

  // Never on an SSO-only server: there the link is the only way in.
  on('/accounts/me/sso/unlink', 'session', z.unknown(), async ({ accountId }) => {
    if (config.only) return { refuse: 'sso_only' };
    await unlinkSso(db, accountId);
    return { account: accountId };
  });

  // Passkeys and the recovery code go; the account and its members stay (D57).
  on('/accounts/me/sso/move', 'session', z.unknown(), async ({ accountId }) => {
    await moveToSsoOnly(db, accountId);
    return { account: accountId };
  });
}
