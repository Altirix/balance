import {
  PIN_INCORRECT_CODE,
  type RemovePinRequest,
  type RotateLinkRequest,
  type SetPinRequest,
  type UnlockRequest,
  type GroupSecurityResponse,
} from '@balance/schema';
import { hashPin, verifyPin } from '../auth/pin';
import { hashGroupToken, tokenHashesEqual } from '../auth/token';
import { removePin, rotateToken, storePin, storeUnlock } from '../db/group-security';
import { errorBody } from '../http/errors';
import type { Api, ApiContext } from '../http/route';
import { utcDate } from '../local-date';
import type { PinWorkKind } from '../security/rate-limit';

/*
 * Group PIN (D03) and link rotation (D26). All are POST with a JSON body, so no secret is ever in
 * a URL. No response, error, or log line holds a token, a grant, a PIN, or a hash of one.
 *
 * | Route | Effect |
 * |---|---|
 * | `POST /groups/:id/unlock` | right PIN: adds the grant of the device |
 * | `POST /groups/:id/pin` | sets or changes the PIN, revokes all grants |
 * | `POST /groups/:id/pin/remove` | removes the PIN, revokes all grants |
 * | `POST /groups/:id/link` | replaces the token, revokes all grants |
 */

const pinIncorrect = (c: ApiContext) =>
  c.json(errorBody(PIN_INCORRECT_CODE, 'The PIN is not right.'), 403);

const securityBody = (pinSet: boolean): GroupSecurityResponse => ({ pin_set: pinSet });

/** Today, by the real clock: the date stored with a grant. */
const today = () => utcDate(new Date());

/** A new grant of the request's device. */
const newGrant = (body: { device_id: string; grant: string }) => ({
  deviceId: body.device_id,
  grantHash: hashGroupToken(body.grant),
  date: today(),
});

/**
 * Runs slow PIN work under the PIN budgets and a hash slot (`reservePinWork`, PIN review, R1).
 * `work` gets `verify`, which checks a PIN against the stored hash (at most once, only for kind
 * `verify`), and returns the response to send, or null when the work is done. Refusals (429)
 * come before any hash runs.
 */
async function withPinWork(
  c: ApiContext,
  api: Api,
  kind: PinWorkKind,
  work: (verify: (pin: string, stored: string) => Promise<boolean>) => Promise<Response | null>,
): Promise<Response | null> {
  const hold = api.rate.reservePinWork(c, c.get('group').id, kind);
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

/** `POST /groups/:id/unlock`: a right PIN stores the grant of the device. */
export async function unlock(c: ApiContext, api: Api, body: UnlockRequest): Promise<Response> {
  const group = c.get('group');
  const { pinHash, tokenHash } = c.get('credentials');
  // No PIN: nothing to unlock, nothing stored. The client goes on without a grant.
  if (pinHash === null) return c.json(securityBody(false));
  const refused = await withPinWork(c, api, 'verify', async (verify) =>
    (await verify(body.pin, pinHash)) ? null : pinIncorrect(c),
  );
  if (refused !== null) return refused;
  await storeUnlock(api.db, {
    groupId: group.id,
    tokenHash,
    verifiedPinHash: pinHash,
    grant: newGrant(body),
    maxGrants: api.limits.quota.maxPinGrantsPerGroup,
  });
  return c.json(securityBody(true));
}

/** `POST /groups/:id/pin`: sets or changes the PIN. A change needs the current one. */
export async function setPin(c: ApiContext, api: Api, body: SetPinRequest): Promise<Response> {
  const { pinHash, tokenHash } = c.get('credentials');
  // Changing a PIN needs the current one, also from a device that holds a grant.
  if (pinHash !== null && body.current_pin === null) return pinIncorrect(c);
  let newPinHash = '';
  // One hold for both hashes (check the current PIN, hash the new one).
  const kind = pinHash === null ? 'hash' : 'verify';
  const refused = await withPinWork(c, api, kind, async (verify) => {
    const current = body.current_pin;
    if (pinHash !== null && current !== null && !(await verify(current, pinHash))) {
      return pinIncorrect(c);
    }
    newPinHash = await hashPin(body.new_pin);
    return null;
  });
  if (refused !== null) return refused;
  await storePin(api.db, {
    groupId: c.get('group').id,
    tokenHash,
    expectedPinHash: pinHash,
    newPinHash,
    grant: newGrant(body),
  });
  return c.json(securityBody(true));
}

/** `POST /groups/:id/pin/remove`. */
export async function removeGroupPin(
  c: ApiContext,
  api: Api,
  body: RemovePinRequest,
): Promise<Response> {
  const { pinHash, tokenHash } = c.get('credentials');
  if (pinHash === null) return c.json(securityBody(false));
  const refused = await withPinWork(c, api, 'verify', async (verify) =>
    (await verify(body.current_pin, pinHash)) ? null : pinIncorrect(c),
  );
  if (refused !== null) return refused;
  await removePin(api.db, { groupId: c.get('group').id, tokenHash, verifiedPinHash: pinHash });
  return c.json(securityBody(false));
}

/** `POST /groups/:id/link`: replaces the token (D26). */
export async function rotateLink(
  c: ApiContext,
  api: Api,
  body: RotateLinkRequest,
): Promise<Response> {
  const group = c.get('group');
  const { tokenHash, grantHash } = c.get('credentials');
  const newTokenHash = hashGroupToken(body.token);
  // A retry after a lost response: the device already uses the new token (D06 style
  // idempotency). Nothing changes; the grants of the first call stay.
  if (tokenHashesEqual(newTokenHash, tokenHash)) return c.json(securityBody(group.pinSet));
  const result = await rotateToken(api.db, {
    groupId: group.id,
    oldTokenHash: tokenHash,
    newTokenHash,
    presentedGrantHash: grantHash,
    grant: newGrant(body),
  });
  // The old link is cut off, so whoever spent the PIN budget with it is gone too.
  api.rate.resetPinAttempts(group.id);
  // Scan jobs started with the old link are dropped too (M5 review, U12).
  api.scan?.dropGroup(group.id);
  return c.json(securityBody(result.pinSet));
}
