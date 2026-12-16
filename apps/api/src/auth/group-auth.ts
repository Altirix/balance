import { and, eq } from 'drizzle-orm';
import {
  ACCOUNT_SESSION_HEADER,
  GROUP_DELETED_CODE,
  PIN_GRANT_HEADER,
  PIN_REQUIRED_CODE,
} from '@balance/schema';
import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { AUTH_CHALLENGE_HEADER, AUTH_HEADER, AUTH_SCHEME } from '../constants';
import type { Database } from '../db/client';
import { isDeletedGroupToken } from '../db/group-delete';
import { groups, pinGrants } from '../db/schema/index';
import { errorBody } from '../http/errors';
import { tooManyRequests, type RateLimits } from '../security/rate-limit';
import { hashGroupToken, isGroupTokenFormat, readBearerToken, tokenHashesEqual } from './token';

/** Group that the request token opened. The token hash and PIN hash are not exposed. */
interface AuthenticatedGroup {
  id: string;
  name: string;
  baseCurrency: string;
  timeZone: string;
  headSeq: number;
  /** True when the group has a PIN (D03). */
  pinSet: boolean;
  /** True for the public demo group (D36), which refuses some routes (`demo/refuse.ts`). */
  demo: boolean;
}

/**
 * Credentials that opened the group, for routes that change them (PIN and link rotation). Hashes
 * only. Never put any of them in a response, an error, or a log.
 */
interface GroupCredentials {
  /** SHA-256 of the Bearer token of the request. */
  tokenHash: Uint8Array;
  /** Stored PIN hash, or null when the group has no PIN. */
  pinHash: string | null;
  /** SHA-256 of the valid PIN grant of the request, or null (no PIN, or not checked). */
  grantHash: Uint8Array | null;
  /**
   * SHA-256 of the account session in `X-Account-Session` (D52), or null when the header is
   * missing or malformed. Not checked here: the routes that need an account look it up, and a push
   * checks it again under the group row lock.
   */
  accountSessionHash: Uint8Array | null;
}

/** Hono environment of routes behind `groupAuth`: `c.get('group')` is the authenticated group. */
export interface GroupAuthEnv {
  Variables: { group: AuthenticatedGroup; credentials: GroupCredentials };
}

export interface GroupAuthOptions {
  /**
   * When the group has a PIN, also require a valid PIN grant (default true). Only the unlock
   * route turns this off: it is where a device gets its grant.
   */
  requireGrant?: boolean;
}

/** Error code of the uniform 401. */
const UNAUTHORIZED_CODE = 'unauthorized';

/**
 * The one 401 response for every auth failure (02 Architecture section 11.4: same 401 for all
 * failures). It does not say whether a group exists or why the token failed.
 */
export function unauthorized(c: Context): Response {
  c.header(AUTH_CHALLENGE_HEADER, AUTH_SCHEME);
  return c.json(errorBody(UNAUTHORIZED_CODE, 'Missing or invalid group token.'), 401);
}

/**
 * The 403 for a request whose token is valid but whose group has a PIN and the request has no
 * valid grant. The device asks the member for the PIN. It is not charged to any budget: the
 * request already proved the 128-bit token, and a grant has 128 bits too.
 */
export function pinRequired(c: Context): Response {
  return c.json(errorBody(PIN_REQUIRED_CODE, 'This group needs its PIN on this device.'), 403);
}

/**
 * The 410 for a request whose token was the last token of a deleted group (D27, O3), or whose
 * group was deleted while it ran. The device removes the group and its data. Only a holder of
 * that token learns that the group was deleted; any other token gets the uniform 401.
 */
export function groupDeleted(c: Context): Response {
  return c.json(errorBody(GROUP_DELETED_CODE, 'This group was deleted.'), 410);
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
 *
 * PIN (D03). When the group has a PIN, a valid token is not enough: the request must
 * also carry the PIN grant of the device in `X-Pin-Grant`, else it gets `pinRequired` (403).
 * Only the unlock route sets `requireGrant: false`.
 *
 * Deleted group (D27, O3). A group marked deleted, or a token found in the tombstones, gets 410
 * `group_deleted` before any PIN check. It is not charged to the failed-auth budget: the request
 * proved the 128-bit token.
 */
export function groupAuth(
  db: Database,
  limits?: Pick<RateLimits, 'chargeAuthFailure'> & Partial<Pick<RateLimits, 'checkAuthFailure'>>,
  options: GroupAuthOptions = {},
) {
  const requireGrant = options.requireGrant ?? true;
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
        pinHash: groups.pinHash,
        deletedAt: groups.deletedAt,
        demo: groups.demo,
      })
      .from(groups)
      .where(eq(groups.tokenHash, hash))
      .limit(1);
    if (row === undefined || !tokenHashesEqual(row.tokenHash, hash)) {
      // An IP that spent its failed-auth budget gets 429 before the tombstone read (M4 review, T9).
      const spent = limits?.checkAuthFailure?.(c);
      if (spent !== undefined && !spent.allowed) return tooManyRequests(c, spent.retryAfterSeconds);
      return (await isDeletedGroupToken(db, hash)) ? groupDeleted(c) : reject(c);
    }
    if (row.deletedAt !== null) return groupDeleted(c);
    // The token must open the group the path names. Same 401, not charged: the token is real.
    const pathId = c.req.param('id');
    if (pathId !== undefined && pathId !== row.id) return unauthorized(c);
    let grantHash: Uint8Array | null = null;
    if (row.pinHash !== null && requireGrant) {
      grantHash = await findGrant(db, row.id, c.req.header(PIN_GRANT_HEADER));
      if (grantHash === null) return pinRequired(c);
    }
    c.set('group', {
      id: row.id,
      name: row.name,
      baseCurrency: row.baseCurrency,
      timeZone: row.timeZone,
      headSeq: row.headSeq,
      pinSet: row.pinHash !== null,
      demo: row.demo,
    });
    const session = c.req.header(ACCOUNT_SESSION_HEADER)?.trim();
    const accountSessionHash =
      session !== undefined && isGroupTokenFormat(session) ? hashGroupToken(session) : null;
    c.set('credentials', { tokenHash: hash, pinHash: row.pinHash, grantHash, accountSessionHash });
    await next();
  });
}

/**
 * Finds the PIN grant of a request in a group. Returns its hash when the header holds a
 * well-formed grant whose hash is stored for this group, else null. The grant has 128 random
 * bits, so like the token it needs no slow hash, and the hashes are compared in constant time.
 */
async function findGrant(
  db: Pick<Database, 'select'>,
  groupId: string,
  header: string | undefined,
): Promise<Uint8Array | null> {
  const grant = header?.trim();
  if (grant === undefined || !isGroupTokenFormat(grant)) return null;
  const hash = hashGroupToken(grant);
  const [row] = await db
    .select({ grantHash: pinGrants.grantHash })
    .from(pinGrants)
    .where(and(eq(pinGrants.groupId, groupId), eq(pinGrants.grantHash, hash)))
    .limit(1);
  return row !== undefined && tokenHashesEqual(row.grantHash, hash) ? hash : null;
}
