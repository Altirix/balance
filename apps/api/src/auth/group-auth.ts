import { and, eq, isNull } from 'drizzle-orm';
import { PIN_GRANT_HEADER } from '@balance/schema';
import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { AUTH_HEADER } from '../constants';
import type { Database } from '../db/client';
import { isDeletedGroupToken } from '../db/group-security';
import { groups, pinGrants } from '../db/schema/index';
import { refusalResponse, tooManyRequests } from '../http/errors';
import type { ApiEnv } from '../http/route';
import type { RateLimits } from '../security/rate-limit';
import { readSessionHash } from './account-auth';
import { hashGroupToken, hashHeaderSecret, readBearerToken, tokenHashesEqual } from './token';

export interface AuthenticatedGroup {
  id: string;
  name: string;
  baseCurrency: string;
  timeZone: string;
  headSeq: number;
  pinSet: boolean;
  demo: boolean;
}

/** Never put any of these in a response, an error, or a log. */
export interface GroupCredentials {
  tokenHash: Uint8Array;
  pinHash: string | null;
  grantHash: Uint8Array | null;
  /** Not checked here: the routes that need an account do. */
  accountSessionHash: Uint8Array | null;
}

/**
 * Only failed requests charge the IP (F3), so a stranger on a shared IP cannot lock members out;
 * 410 before any PIN check (D27).
 */
export function groupAuth(
  db: Database,
  limits?: Pick<RateLimits, 'chargeAuthFailure'> & Partial<Pick<RateLimits, 'checkAuthFailure'>>,
  options: { requireGrant?: boolean } = {},
) {
  const requireGrant = options.requireGrant ?? true;
  const reject = (c: Context): Response => {
    const budget = limits?.chargeAuthFailure(c);
    if (budget !== undefined && !budget.allowed) {
      return tooManyRequests(c, budget.retryAfterSeconds);
    }
    return refusalResponse(c, 'unauthorized');
  };
  return createMiddleware<ApiEnv>(async (c, next) => {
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
      return (await isDeletedGroupToken(db, hash))
        ? refusalResponse(c, 'group_deleted')
        : reject(c);
    }
    if (row.deletedAt !== null) return refusalResponse(c, 'group_deleted');
    // The token must open the group the path names. Same 401, not charged: the token is real.
    const pathId = c.req.param('id');
    if (pathId !== undefined && pathId !== row.id) return refusalResponse(c, 'unauthorized');
    let grantHash: Uint8Array | null = null;
    if (row.pinHash !== null && requireGrant) {
      grantHash = await findGrant(db, row.id, c.req.header(PIN_GRANT_HEADER));
      if (grantHash === null) return refusalResponse(c, 'pin_required');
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
    const accountSessionHash = readSessionHash(c);
    c.set('credentials', { tokenHash: hash, pinHash: row.pinHash, grantHash, accountSessionHash });
    await next();
  });
}

/** Whether the request holds the link of a group; the demo's link is public, so it does not count. */
export async function holdsGroupLink(db: Database, c: Context): Promise<boolean> {
  const token = readBearerToken(c.req.header(AUTH_HEADER));
  if (token === null) return false;
  const live = and(isNull(groups.deletedAt), eq(groups.demo, false));
  const rows = await db
    .select({ id: groups.id })
    .from(groups)
    .where(and(eq(groups.tokenHash, hashGroupToken(token)), live));
  return rows.length > 0;
}

/** 128 bits: no slow hash. */
async function findGrant(
  db: Pick<Database, 'select'>,
  groupId: string,
  header: string | undefined,
): Promise<Uint8Array | null> {
  const hash = hashHeaderSecret(header);
  if (hash === null) return null;
  const [row] = await db
    .select({ grantHash: pinGrants.grantHash })
    .from(pinGrants)
    .where(and(eq(pinGrants.groupId, groupId), eq(pinGrants.grantHash, hash)))
    .limit(1);
  return row !== undefined && tokenHashesEqual(row.grantHash, hash) ? hash : null;
}
