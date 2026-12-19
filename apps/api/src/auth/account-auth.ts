import {
  ACCOUNT_REQUIRED_CODE,
  ACCOUNT_SESSION_HEADER,
  SESSION_INVALID_CODE,
  SSO_ONLY_CODE,
} from '@balance/schema';
import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { findAccountSession } from '../db/accounts';
import type { Database } from '../db/client';
import { errorBody } from '../http/errors';
import { tooManyRequests, type RateLimits } from '../security/rate-limit';
import { declareAccess } from './access';
import { hashHeaderSecret } from './token';

/** Hono environment of routes behind `accountAuth`. Hashes only: never the session itself. */
export interface AccountAuthEnv {
  Variables: { accountId: string; sessionHash: Uint8Array };
}

/** The 403 of a link-only session on a route it does not open (D57). */
function ssoOnly(c: Context): Response {
  return c.json(errorBody(SSO_ONLY_CODE, 'Link SSO to this account first.'), 403);
}

/** The 403 of a push that writes as a linked member without its account (D52). */
export function accountRequired(c: Context): Response {
  return c.json(
    errorBody(ACCOUNT_REQUIRED_CODE, 'Sign in to the account of this member on this device.'),
    403,
  );
}

/** The 401 of an account route whose session is missing or ended. */
export function sessionInvalid(c: Context): Response {
  return c.json(errorBody(SESSION_INVALID_CODE, 'Sign in again on this device.'), 401);
}

/** SHA-256 of the account session header, or null when it is missing or malformed. */
export function readSessionHash(c: Context): Uint8Array | null {
  return hashHeaderSecret(c.req.header(ACCOUNT_SESSION_HEADER));
}

/**
 * Middleware of the account routes of a signed-in device (D52). Reads `X-Account-Session`, finds
 * its account by the SHA-256 hash, and sets `accountId`. A request whose session opens no account,
 * or ran out (D57), is charged to the failed-auth budget of its IP, like a wrong group token (F3).
 * A link-only session (D57) passes only where `linkOnly` is set. A found session uses the
 * signed-in budgets of its IP and its account (Fable review, A4), so no session route goes
 * without a budget.
 */
export function accountAuth(
  db: Database,
  limits: Pick<RateLimits, 'chargeAuthFailure' | 'takeAccountSession'>,
  opts: { linkOnly: boolean; today: () => string },
) {
  const access = opts.linkOnly ? 'account-any-session' : 'account-session';
  const gate = createMiddleware<AccountAuthEnv>(async (c, next) => {
    const hash = readSessionHash(c);
    const found = hash === null ? null : await findAccountSession(db, hash, opts.today());
    if (hash === null || found === null) {
      const budget = limits.chargeAuthFailure(c);
      if (!budget.allowed) return tooManyRequests(c, budget.retryAfterSeconds);
      return sessionInvalid(c);
    }
    if (found.linkOnly && !opts.linkOnly) return ssoOnly(c);
    const budget = limits.takeAccountSession(c, found.accountId);
    if (!budget.allowed) return tooManyRequests(c, budget.retryAfterSeconds);
    c.set('accountId', found.accountId);
    c.set('sessionHash', hash);
    await next();
  });
  return declareAccess(access, gate);
}
