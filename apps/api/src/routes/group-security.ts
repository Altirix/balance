import { Hono, type Context } from 'hono';
import type { z } from 'zod';
import {
  PIN_CHANGED_CODE,
  PIN_DEVICES_FULL_CODE,
  PIN_INCORRECT_CODE,
  RemovePinRequest,
  RotateLinkRequest,
  SetPinRequest,
  TOKEN_IN_USE_CODE,
  UnlockRequest,
  type GroupSecurityResponse,
} from '@balance/schema';
import { groupAuth, pinRequired, unauthorized, type GroupAuthEnv } from '../auth/group-auth';
import { hashPin, verifyPin } from '../auth/pin';
import { hashGroupToken, tokenHashesEqual } from '../auth/token';
import type { Database } from '../db/client';
import {
  CredentialsChangedError,
  GrantRevokedError,
  PinChangedError,
  PinDevicesFullError,
  removePin,
  rotateToken,
  SecretInUseError,
  storePin,
  storeUnlock,
  utcDate,
} from '../db/group-security';
import { errorBody } from '../http/errors';
import type { RateLimits } from '../security/rate-limit';
import type { GroupQuota } from '../security/quota';

/** Paths under the API prefix. */
export const UNLOCK_PATH = '/groups/:id/unlock';
export const PIN_PATH = '/groups/:id/pin';
export const PIN_REMOVE_PATH = '/groups/:id/pin/remove';
export const LINK_PATH = '/groups/:id/link';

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
  if (err instanceof GrantRevokedError) return pinRequired(c);
  if (err instanceof PinChangedError) return pinChanged(c);
  if (err instanceof PinDevicesFullError) {
    const body = errorBody(
      PIN_DEVICES_FULL_CODE,
      'Too many devices use this PIN. Change the PIN to start again.',
    );
    return c.json(body, 409);
  }
  if (err instanceof SecretInUseError) {
    return c.json(errorBody(TOKEN_IN_USE_CODE, 'Make a new secret and try again.'), 409);
  }
  throw err;
}

/** Options of `groupSecurityRoutes`. */
export interface GroupSecurityRoutesOptions {
  /** Clock for the stored grant date. Tests only. */
  now?: () => Date;
}

/**
 * Group PIN (D03) and link rotation (D26) routes under the API prefix. All are POST with a JSON
 * body, so no secret is ever in a URL. No response, error, or log line holds a token, a grant, a
 * PIN, or a hash of one.
 *
 * | Route | Auth | Effect |
 * |---|---|---|
 * | `POST /groups/:id/unlock` | token | right PIN: stores the device grant |
 * | `POST /groups/:id/pin` | token and grant | sets or changes the PIN, revokes all grants |
 * | `POST /groups/:id/pin/remove` | token and grant | removes the PIN, revokes all grants |
 * | `POST /groups/:id/link` | token and grant | replaces the token, revokes all grants |
 */
export function groupSecurityRoutes(
  db: Database,
  quota: GroupQuota,
  limits: Pick<
    RateLimits,
    'chargeAuthFailure' | 'reservePinAttempt' | 'resetPinAttempts' | 'push'
  >,
  options: GroupSecurityRoutesOptions = {},
): Hono<Env> {
  const routes = new Hono<Env>();
  const today = () => utcDate(options.now?.() ?? new Date());
  const withGrant = groupAuth(db, limits);
  const tokenOnly = groupAuth(db, limits, { requireGrant: false });

  /**
   * Checks a PIN against the stored hash under the attempt budgets. Returns null when it is
   * right, else the response to send (403 or 429).
   */
  async function checkPin(
    c: Context,
    groupId: string,
    pin: string,
    stored: string,
  ): Promise<Response | null> {
    const hold = limits.reservePinAttempt(c, groupId);
    if (hold instanceof Response) return hold;
    let correct = false;
    try {
      correct = await verifyPin(pin, stored);
    } finally {
      hold.settle(correct);
    }
    return correct ? null : pinIncorrect(c);
  }

  routes.post(UNLOCK_PATH, tokenOnly, async (c) => {
    const group = c.get('group');
    if (c.req.param('id') !== group.id) return unauthorized(c);
    const body = await readSecretBody(c, UnlockRequest);
    if (!body.ok) return body.response;
    const { pinHash, tokenHash } = c.get('credentials');
    // No PIN: nothing to unlock, nothing stored. The client goes on without a grant.
    if (pinHash === null) return c.json(securityBody(false));
    const refused = await checkPin(c, group.id, body.data.pin, pinHash);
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

  routes.post(PIN_PATH, withGrant, limits.push, async (c) => {
    const group = c.get('group');
    if (c.req.param('id') !== group.id) return unauthorized(c);
    const body = await readSecretBody(c, SetPinRequest);
    if (!body.ok) return body.response;
    const { pinHash, tokenHash } = c.get('credentials');
    if (pinHash !== null) {
      // Changing a PIN needs the current one, also from a device that holds a grant.
      if (body.data.current_pin === null) return pinIncorrect(c);
      const refused = await checkPin(c, group.id, body.data.current_pin, pinHash);
      if (refused !== null) return refused;
    }
    const newPinHash = await hashPin(body.data.new_pin);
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

  routes.post(PIN_REMOVE_PATH, withGrant, limits.push, async (c) => {
    const group = c.get('group');
    if (c.req.param('id') !== group.id) return unauthorized(c);
    const body = await readSecretBody(c, RemovePinRequest);
    if (!body.ok) return body.response;
    const { pinHash, tokenHash } = c.get('credentials');
    if (pinHash === null) return c.json(securityBody(false));
    const refused = await checkPin(c, group.id, body.data.current_pin, pinHash);
    if (refused !== null) return refused;
    try {
      await removePin(db, { groupId: group.id, tokenHash, verifiedPinHash: pinHash });
    } catch (err) {
      return storeErrorResponse(c, err);
    }
    return c.json(securityBody(false));
  });

  routes.post(LINK_PATH, withGrant, limits.push, async (c) => {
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
    return c.json(securityBody(result.pinSet));
  });

  return routes;
}
