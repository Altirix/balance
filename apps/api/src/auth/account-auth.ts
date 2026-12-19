import { ACCOUNT_SESSION_HEADER } from '@balance/schema';
import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { findAccountSession, findSession } from '../db/accounts';
import type { Database } from '../db/client';
import { refusalResponse, tooManyRequests } from '../http/errors';
import type { ApiEnv } from '../http/route';
import type { RateLimits } from '../security/rate-limit';
import { hashHeaderSecret } from './token';

export function readSessionHash(c: Context): Uint8Array | null {
  return hashHeaderSecret(c.req.header(ACCOUNT_SESSION_HEADER));
}

/** Charges no budget. */
export async function sessionAccountId(db: Database, c: Context): Promise<string | null> {
  const hash = readSessionHash(c);
  return hash === null ? null : await findSession(db, hash);
}

/** Unknown sessions charge the failed-auth budget (F3); found ones the signed-in budgets (A4). */
export function accountAuth(
  db: Database,
  limits: Pick<RateLimits, 'chargeAuthFailure' | 'takeAccountSession'>,
  opts: { linkOnly: boolean; today: () => string },
) {
  return createMiddleware<ApiEnv>(async (c, next) => {
    const hash = readSessionHash(c);
    const found = hash === null ? null : await findAccountSession(db, hash, opts.today());
    if (hash === null || found === null) {
      const budget = limits.chargeAuthFailure(c);
      if (!budget.allowed) return tooManyRequests(c, budget.retryAfterSeconds);
      return refusalResponse(c, 'session_invalid');
    }
    if (found.linkOnly && !opts.linkOnly) return refusalResponse(c, 'link_sso');
    const budget = limits.takeAccountSession(c, found.accountId);
    if (!budget.allowed) return tooManyRequests(c, budget.retryAfterSeconds);
    c.set('accountId', found.accountId);
    c.set('sessionHash', hash);
    await next();
  });
}
