import { Hono, type Context } from 'hono';
import type { z } from 'zod';
import {
  PIN_CHANGED_CODE,
  PIN_INCORRECT_CODE,
  RemovePinRequest,
  RotateLinkRequest,
  SetPinRequest,
  TOKEN_IN_USE_CODE,
  UnlockRequest,
  type GroupSecurityResponse,
} from '@balance/schema';
import {
  groupAuth,
  groupDeleted,
  pinRequired,
  unauthorized,
  type GroupAuthEnv,
} from '../auth/group-auth';
import { hashPin, verifyPin } from '../auth/pin';
import { hashGroupToken, tokenHashesEqual } from '../auth/token';
import type { Database } from '../db/client';
import {
  CredentialsChangedError,
  GrantRevokedError,
  GroupDeletedError,
  PinChangedError,
  removePin,
  rotateToken,
  SecretInUseError,
  storePin,
  storeUnlock,
} from '../db/group-security';
import { utcDate } from '../local-date';
import { refuseInDemo } from '../demo/refuse';
import { errorBody } from '../http/errors';
import type { ScanService } from '../scan/service';
import type { PinWorkKind, RateLimits } from '../security/rate-limit';
import type { GroupQuota } from '../security/quota';

/** Paths under the API prefix. */
const UNLOCK_PATH = '/groups/:id/unlock';
const PIN_PATH = '/groups/:id/pin';
const PIN_REMOVE_PATH = '/groups/:id/pin/remove';
const LINK_PATH = '/groups/:id/link';

type Env = GroupAuthEnv;

/**
 * Reads a JSON body with a fixed 400 on any problem. Unlike `parseJsonBody` it returns no issue
 * list: these bodies hold a PIN, a token, or a grant, and nothing of them may come back.
 */
async function readSecretBody<S extends z.ZodType>(
  c: Context,
  schema: S,
): Promise<{ ok: true; data: z.infer<S> } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    raw = undefined;
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      response: c.json(errorBody('invalid_request', 'Request body is invalid.'), 400),
    };
  }
  return { ok: true, data: parsed.data };
}

function pinIncorrect(c: Context): Response {
  return c.json(errorBody(PIN_INCORRECT_CODE, 'The PIN is not right.'), 403);
}

function pinChanged(c: Context): Response {
  return c.json(errorBody(PIN_CHANGED_CODE, 'The PIN changed. Try again.'), 409);
}

function securityBody(pinSet: boolean): GroupSecurityResponse {
  return { pin_set: pinSet };
}

/** Maps a store error to its response, or rethrows. */
function storeErrorResponse(c: Context, err: unknown): Response {
  if (err instanceof CredentialsChangedError) return unauthorized(c);
  if (err instanceof GroupDeletedError) return groupDeleted(c);
  if (err instanceof GrantRevokedError) return pinRequired(c);
  if (err instanceof PinChangedError) return pinChanged(c);
  if (err instanceof SecretInUseError) {
    return c.json(errorBody(TOKEN_IN_USE_CODE, 'Make a new secret and try again.'), 409);
  }
  throw err;
}

/** Options of `groupSecurityRoutes`. */
export interface GroupSecurityRoutesOptions {
  /** Clock for the stored grant date. Tests only. */
  now?: () => Date;
  /** The scan service, when the scan is on. A link rotation drops the scan jobs of the group. */
  scan?: Pick<ScanService, 'dropGroup'>;
}

/**
 * Group PIN (D03) and link rotation (D26) routes under the API prefix. All are POST with a JSON
 * body, so no secret is ever in a URL. No response, error, or log line holds a token, a grant, a
 * PIN, or a hash of one.
 *
 * | Route | Auth | Effect |
 * |---|---|---|
 * | `POST /groups/:id/unlock` | token | right PIN: adds the grant of the device |
 * | `POST /groups/:id/pin` | token and grant | sets or changes the PIN, revokes all grants |
 * | `POST /groups/:id/pin/remove` | token and grant | removes the PIN, revokes all grants |
 * | `POST /groups/:id/link` | token and grant | replaces the token, revokes all grants |
 */
export function groupSecurityRoutes(
  db: Database,
  quota: GroupQuota,
  limits: Pick<
    RateLimits,
    'chargeAuthFailure' | 'reservePinWork' | 'resetPinAttempts' | 'push' | 'unlock'
  >,
  options: GroupSecurityRoutesOptions = {},
): Hono<Env> {
  const routes = new Hono<Env>();
  const today = () => utcDate(options.now?.() ?? new Date());
  const withGrant = groupAuth(db, limits);
  const tokenOnly = groupAuth(db, limits, { requireGrant: false });

  /**
   * Runs slow PIN work under the PIN budgets and a hash slot (`reservePinWork`, PIN review, R1). `work`
   * gets `verify`, which checks a PIN against the stored hash (at most once, only for kind
   * `verify`), and returns the response to send, or null when the work is done. Refusals (429)
   * come before any hash runs.
   */
  async function withPinWork(
    c: Context,
    groupId: string,
    kind: PinWorkKind,
    work: (verify: (pin: string, stored: string) => Promise<boolean>) => Promise<Response | null>,
  ): Promise<Response | null> {
    const hold = limits.reservePinWork(c, groupId, kind);
    if (hold instanceof Response) return hold;
    let correct = kind === 'hash';
    try {
      await hold.ready;
      return await work(async (pin, stored) => {
        correct = await verifyPin(pin, stored);
        return correct;
      });
    } finally {
      hold.settle(correct);
    }
  }

  routes.post(UNLOCK_PATH, tokenOnly, limits.unlock, async (c) => {
    const group = c.get('group');
    if (c.req.param('id') !== group.id) return unauthorized(c);
    const body = await readSecretBody(c, UnlockRequest);
    if (!body.ok) return body.response;
    const { pinHash, tokenHash } = c.get('credentials');
    // No PIN: nothing to unlock, nothing stored. The client goes on without a grant.
    if (pinHash === null) return c.json(securityBody(false));
    const refused = await withPinWork(c, group.id, 'verify', async (verify) =>
      (await verify(body.data.pin, pinHash)) ? null : pinIncorrect(c),
    );
    if (refused !== null) return refused;
    try {
      await storeUnlock(db, {
        groupId: group.id,
        tokenHash,
        verifiedPinHash: pinHash,
        grant: {
          deviceId: body.data.device_id,
          grantHash: hashGroupToken(body.data.grant),
          date: today(),
        },
        maxGrants: quota.maxPinGrantsPerGroup,
      });
    } catch (err) {
      return storeErrorResponse(c, err);
    }
    return c.json(securityBody(true));
  });

  // The public demo group keeps no PIN and keeps its link (D36): one visitor must not lock out
  // the others, and the start page must not hand out a dead link.
  routes.post(PIN_PATH, withGrant, refuseInDemo(), limits.push, async (c) => {
    const group = c.get('group');
    if (c.req.param('id') !== group.id) return unauthorized(c);
    const body = await readSecretBody(c, SetPinRequest);
    if (!body.ok) return body.response;
    const { pinHash, tokenHash } = c.get('credentials');
    // Changing a PIN needs the current one, also from a device that holds a grant.
    if (pinHash !== null && body.data.current_pin === null) return pinIncorrect(c);
    let newPinHash = '';
    // One hold for both hashes (check the current PIN, hash the new one).
    const refused = await withPinWork(
      c,
      group.id,
      pinHash === null ? 'hash' : 'verify',
      async (verify) => {
        const current = body.data.current_pin;
        if (pinHash !== null && current !== null && !(await verify(current, pinHash))) {
          return pinIncorrect(c);
        }
        newPinHash = await hashPin(body.data.new_pin);
        return null;
      },
    );
    if (refused !== null) return refused;
    try {
      await storePin(db, {
        groupId: group.id,
        tokenHash,
        expectedPinHash: pinHash,
        newPinHash,
        grant: {
          deviceId: body.data.device_id,
          grantHash: hashGroupToken(body.data.grant),
          date: today(),
        },
      });
    } catch (err) {
      return storeErrorResponse(c, err);
    }
    return c.json(securityBody(true));
  });

  routes.post(PIN_REMOVE_PATH, withGrant, refuseInDemo(), limits.push, async (c) => {
    const group = c.get('group');
    if (c.req.param('id') !== group.id) return unauthorized(c);
    const body = await readSecretBody(c, RemovePinRequest);
    if (!body.ok) return body.response;
    const { pinHash, tokenHash } = c.get('credentials');
    if (pinHash === null) return c.json(securityBody(false));
    const refused = await withPinWork(c, group.id, 'verify', async (verify) =>
      (await verify(body.data.current_pin, pinHash)) ? null : pinIncorrect(c),
    );
    if (refused !== null) return refused;
    try {
      await removePin(db, { groupId: group.id, tokenHash, verifiedPinHash: pinHash });
    } catch (err) {
      return storeErrorResponse(c, err);
    }
    return c.json(securityBody(false));
  });

  routes.post(LINK_PATH, withGrant, refuseInDemo(), limits.push, async (c) => {
    const group = c.get('group');
    if (c.req.param('id') !== group.id) return unauthorized(c);
    const body = await readSecretBody(c, RotateLinkRequest);
    if (!body.ok) return body.response;
    const { tokenHash, grantHash } = c.get('credentials');
    const newTokenHash = hashGroupToken(body.data.token);
    // A retry after a lost response: the device already uses the new token (D06 style
    // idempotency). Nothing changes; the grants of the first call stay.
    if (tokenHashesEqual(newTokenHash, tokenHash)) return c.json(securityBody(group.pinSet));
    let result;
    try {
      result = await rotateToken(db, {
        groupId: group.id,
        oldTokenHash: tokenHash,
        newTokenHash,
        presentedGrantHash: grantHash,
        grant: {
          deviceId: body.data.device_id,
          grantHash: hashGroupToken(body.data.grant),
          date: today(),
        },
      });
    } catch (err) {
      return storeErrorResponse(c, err);
    }
    // The old link is cut off, so whoever spent the PIN budget with it is gone too.
    limits.resetPinAttempts(group.id);
    // Scan jobs started with the old link are dropped too (M5 review, U12).
    options.scan?.dropGroup(group.id);
    return c.json(securityBody(result.pinSet));
  });

  return routes;
}
