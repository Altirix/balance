import { eq } from 'drizzle-orm';
import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { AUTH_CHALLENGE_HEADER, AUTH_HEADER, AUTH_SCHEME } from '../constants';
import type { Database } from '../db/client';
import { groups } from '../db/schema/index';
import { errorBody } from '../http/errors';
import { tooManyRequests, type RateLimits } from '../security/rate-limit';
import { hashGroupToken, readBearerToken, tokenHashesEqual } from './token';

/** Group that the request token opened. The token hash and PIN hash are not exposed. */
export interface AuthenticatedGroup {
  id: string;
  name: string;
  baseCurrency: string;
  timeZone: string;
  headSeq: number;
}

/** Hono environment of routes behind `groupAuth`: `c.get('group')` is the authenticated group. */
export interface GroupAuthEnv {
  Variables: { group: AuthenticatedGroup };
}

/** Error code of the uniform 401. */
export const UNAUTHORIZED_CODE = 'unauthorized';

/**
 * The one 401 response for every auth failure (02 Architecture section 8: same 401 for all
 * failures). It does not say whether a group exists or why the token failed.
 */
export function unauthorized(c: Context): Response {
  c.header(AUTH_CHALLENGE_HEADER, AUTH_SCHEME);
  return c.json(errorBody(UNAUTHORIZED_CODE, 'Missing or invalid group token.'), 401);
}

/**
 * Middleware that reads `Authorization: Bearer <token>`, finds the group by SHA-256 token hash
 * (D01), and sets `group` on the context. The token is read only from this header, never from the
 * query string or path, and is never logged or put in an error.
 *
 * Failed-auth budget (F3). The token is looked up first. A request whose token opens a group is
 * never refused by the budget, so a stranger who spends the budget of a shared IP cannot lock
 * members out. Only a request that fails is charged to the IP, and an IP with no budget left
 * gets 429 instead of 401. The lookup runs for every well-formed token, also over budget: it is
 * one SHA-256 and one unique-index read, bounded by the request size limit. That cost is
 * acceptable because the budget is not what protects the token: a 128-bit token cannot be
 * guessed at any request rate, and the lookup compares a hash, so it leaks no timing about
 * the token. A request with no well-formed token is refused without a database read.
 */
export function groupAuth(db: Database, limits?: Pick<RateLimits, 'chargeAuthFailure'>) {
  const reject = (c: Context): Response => {
    const budget = limits?.chargeAuthFailure(c);
    if (budget !== undefined && !budget.allowed)
      return tooManyRequests(c, budget.retryAfterSeconds);
    return unauthorized(c);
  };
  return createMiddleware<GroupAuthEnv>(async (c, next) => {
    const token = readBearerToken(c.req.header(AUTH_HEADER));
    if (token === null) return reject(c);
    const hash = hashGroupToken(token);
    const [row] = await db
      .select({
        id: groups.id,
        tokenHash: groups.tokenHash,
        name: groups.name,
        baseCurrency: groups.baseCurrency,
        timeZone: groups.timeZone,
        headSeq: groups.headSeq,
      })
      .from(groups)
      .where(eq(groups.tokenHash, hash))
      .limit(1);
    if (row === undefined || !tokenHashesEqual(row.tokenHash, hash)) return reject(c);
    c.set('group', {
      id: row.id,
      name: row.name,
      baseCurrency: row.baseCurrency,
      timeZone: row.timeZone,
      headSeq: row.headSeq,
    });
    await next();
  });
}
