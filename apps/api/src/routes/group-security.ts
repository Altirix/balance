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
import { rotateToken, storePin, storeUnlock } from '../db/group-security';
import { errorBody } from '../http/errors';
import type { Api, ApiContext } from '../http/route';
import { utcDate } from '../local-date';
import type { PinWorkKind } from '../security/rate-limit';

/** PIN (D03) and rotation (D26) take a POST body, so no secret is in a URL. */

const pinIncorrect = (c: ApiContext) =>
  c.json(errorBody(PIN_INCORRECT_CODE, 'The PIN is not right.'), 403);

const securityBody = (pinSet: boolean): GroupSecurityResponse => ({ pin_set: pinSet });

const newGrant = (body: { device_id: string; grant: string }) => ({
  deviceId: body.device_id,
  grantHash: hashGroupToken(body.grant),
  date: utcDate(new Date()),
});

/** Slow PIN work runs under the PIN budgets and a hash slot (R1); refusals come before any hash. */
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

export async function unlock(c: ApiContext, api: Api, body: UnlockRequest): Promise<Response> {
  const group = c.get('group');
  const { pinHash, tokenHash } = c.get('credentials');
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

export async function setPin(c: ApiContext, api: Api, body: SetPinRequest): Promise<Response> {
  const { pinHash, tokenHash } = c.get('credentials');
  // Changing a PIN needs the current one, also from a device that holds a grant.
  if (pinHash !== null && body.current_pin === null) return pinIncorrect(c);
  let newPinHash = '';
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
  const groupId = c.get('group').id;
  await storePin(api.db, { groupId, tokenHash, expectedPinHash: pinHash, newPinHash: null });
  return c.json(securityBody(false));
}

export async function rotateLink(
  c: ApiContext,
  api: Api,
  body: RotateLinkRequest,
): Promise<Response> {
  const group = c.get('group');
  const { tokenHash, grantHash } = c.get('credentials');
  const newTokenHash = hashGroupToken(body.token);
  // A retry after a lost response: the device already uses the new token. Nothing changes.
  if (tokenHashesEqual(newTokenHash, tokenHash)) return c.json(securityBody(group.pinSet));
  const result = await rotateToken(api.db, {
    groupId: group.id,
    oldTokenHash: tokenHash,
    newTokenHash,
    presentedGrantHash: grantHash,
    grant: newGrant(body),
  });
  api.rate.resetPinAttempts(group.id);
  // Scan jobs started with the old link are dropped too (M5 review, U12).
  api.scan?.dropGroup(group.id);
  return c.json(securityBody(result.pinSet));
}
