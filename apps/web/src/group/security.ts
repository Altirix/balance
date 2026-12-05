import {
  ApiError,
  getGroup,
  removeGroupPin,
  rotateGroupLink,
  setGroupPin,
  unlockGroup,
  type GroupAuth,
} from '../api/client';
import { PENDING_GRANT_KEY, PENDING_GROUP_KEY, PENDING_TOKEN_KEY } from '../app/link-token';
import { ACTIVE_GROUP_KEY, getDeviceId } from '../db/identity';
import { getDb, type BalanceDb, type GroupRow } from '../db/schema';
import { IMPORT_JOB_KEY_PREFIX } from '../features/import/constants';
import { clearReviewDraft } from '../features/scan/draft-store';
import { LOCK_NAME_PREFIX } from '../sync/constants';
import { isWaiting, loadGroupOutbox } from '../sync/outbox';
import { rateRefusedKey } from '../sync/outbox';
import { RATE_NOTICE_KEY_PREFIX } from '../sync/rate-notice';
import { NEXT_CALL_WINDOW_MS } from './constants';
import { newGroupToken } from './token';

/**
 * Group PIN (D03), link rotation (D26), and "Leave group on this device" (F11) on the client.
 *
 * Secrets: the token and the grant live only in the `groups` row. A new token or grant is made on
 * this device and saved in `next_token` / `next_grant` before the call, like a new group token at
 * create. So a lost response cannot lose the key: `recoverCredentials` finds out later which pair
 * the server accepts and keeps it. Nothing here logs or returns a secret to the UI.
 *
 * While the call that sends the new pair may still reach the server (`next_call_until`), a
 * refusal of the pair proves nothing: the check may have reached the server before the change
 * committed. Only a refusal of a check sent after that call finished drops the pair (review R8).
 */

/** How a PIN or link action ended, for the UI. */
export type SecurityOutcome =
  | { kind: 'done'; pinSet: boolean }
  /** The PIN sent is not the group PIN. */
  | { kind: 'incorrect' }
  /** Too many wrong PINs. Wait. */
  | { kind: 'too-many' }
  /** No answer, or the server failed. Nothing is lost; try again. */
  | { kind: 'unreachable' }
  /** The link of this device no longer works (rotated by another device). */
  | { kind: 'link-invalid' }
  /** This device must enter the PIN first. */
  | { kind: 'pin-required' }
  /** Any other refusal. */
  | { kind: 'failed' };

function credsOf(row: Pick<GroupRow, 'token' | 'grant'>): GroupAuth {
  return { token: row.token, grant: row.grant ?? null };
}

function outcomeOf(error: unknown): SecurityOutcome {
  if (!(error instanceof ApiError)) throw error;
  if (error.kind === 'network' || (error.kind === 'http' && error.status >= 500)) {
    return { kind: 'unreachable' };
  }
  if (error.isPinIncorrect) return { kind: 'incorrect' };
  if (error.isPinRequired) return { kind: 'pin-required' };
  if (error.status === 429) return { kind: 'too-many' };
  if (error.status === 401) return { kind: 'link-invalid' };
  return { kind: 'failed' };
}

async function requireGroup(db: BalanceDb, groupId: string): Promise<GroupRow> {
  const row = await db.groups.get(groupId);
  if (row === undefined) throw new Error('Unknown group');
  return row;
}

/** `next_call_until` for a call that starts now. */
function callWindow(): number {
  return Date.now() + NEXT_CALL_WINDOW_MS;
}

/**
 * Records that the server answered the call which sent `nextGrant`. Only from then on may a
 * refusal of the saved pair drop it. After no answer (network error) the server may still be at
 * work, so the window stays until it runs out. A newer call (another tab) keeps its own window.
 */
async function callFinished(
  db: BalanceDb,
  groupId: string,
  nextGrant: string,
  error: unknown,
): Promise<void> {
  if (!(error instanceof ApiError) || error.kind === 'network') return;
  await db.transaction('rw', db.groups, async () => {
    const row = await db.groups.get(groupId);
    if (row?.next_grant === nextGrant) await db.groups.update(groupId, { next_call_until: null });
  });
}

/** True when the server accepts these credentials. Null when that cannot be known now. */
async function accepted(groupId: string, auth: GroupAuth): Promise<boolean | null> {
  try {
    await getGroup(groupId, auth);
    return true;
  } catch (error) {
    if (error instanceof ApiError && error.kind === 'http' && error.status < 500) return false;
    if (error instanceof ApiError) return null;
    throw error;
  }
}

/** What `recoverCredentials` found. */
export type RecoverResult =
  /** Nothing was waiting. */
  | 'none'
  /** The new token or grant works: it is now the one this device uses. */
  | 'promoted'
  /** The new pair does not work: it is dropped. The current pair stays. */
  | 'dropped'
  /** No answer. Both stay; try again later. */
  | 'unknown';

/**
 * Settles a rotation or PIN change whose answer this device never got. Tries the saved new pair
 * (`next_token`, `next_grant`) against the server. When it works, it becomes the pair of this
 * device. When the server refuses it, it is dropped, but only when the check was sent after the
 * call that sent the pair finished (R8); else the pair is kept and the result is `unknown`. The
 * current pair is never dropped here.
 */
export async function recoverCredentials(
  groupId: string,
  db: BalanceDb = getDb(),
): Promise<RecoverResult> {
  const row = await db.groups.get(groupId);
  if (row === undefined) return 'none';
  const nextToken = row.next_token ?? null;
  const nextGrant = row.next_grant ?? null;
  if (nextToken === null && nextGrant === null) return 'none';
  // Read before the check is sent: a call still under way may commit after this check.
  const callMayRun = (row.next_call_until ?? 0) > Date.now();
  const ok = await accepted(groupId, {
    token: nextToken ?? row.token,
    grant: nextGrant ?? row.grant ?? null,
  });
  if (ok === null || (!ok && callMayRun)) return 'unknown';
  await db.transaction('rw', db.groups, async () => {
    const current = await db.groups.get(groupId);
    // Another tab settled it first.
    if (current === undefined) return;
    if (current.next_token !== row.next_token || current.next_grant !== row.next_grant) return;
    await db.groups.update(
      groupId,
      ok
        ? {
            token: nextToken ?? current.token,
            grant: nextGrant ?? current.grant ?? null,
            next_token: null,
            next_grant: null,
            next_call_until: null,
          }
        : { next_token: null, next_grant: null, next_call_until: null },
    );
  });
  return ok ? 'promoted' : 'dropped';
}

/** Settles any waiting pair first. Returns an outcome to stop with, or null to go on. */
async function settleFirst(groupId: string, db: BalanceDb): Promise<SecurityOutcome | null> {
  const result = await recoverCredentials(groupId, db);
  return result === 'unknown' ? { kind: 'unreachable' } : null;
}

/** Reads `pin_set` from the server and keeps it on the group row. Quiet on any failure. */
export async function refreshPinState(
  groupId: string,
  db: BalanceDb = getDb(),
): Promise<boolean | undefined> {
  const row = await db.groups.get(groupId);
  if (row === undefined) return undefined;
  try {
    const info = await getGroup(groupId, credsOf(row));
    await db.groups.update(groupId, { pin_set: info.pin_set });
    return info.pin_set;
  } catch {
    return row.pin_set;
  }
}

/**
 * "Get a new link" (D26). Makes the new token here, saves it, then asks the server to swap it in.
 * The old link stops working at once for every device. This device moves to the new token with
 * its outbox untouched; when the group has a PIN it keeps a new grant and stays unlocked.
 * Safe to call again after a lost answer: the token saved by the earlier try is settled first.
 * When the server took it, that is the result; when not, it is dropped and a new try starts.
 */
export async function rotateLink(
  groupId: string,
  db: BalanceDb = getDb(),
): Promise<SecurityOutcome> {
  const earlier = await recoverCredentials(groupId, db);
  if (earlier === 'unknown') return { kind: 'unreachable' };
  if (earlier === 'promoted') {
    // The earlier try went through: the link is already new. Do not rotate twice.
    const pinSet = (await refreshPinState(groupId, db)) ?? false;
    return { kind: 'done', pinSet };
  }
  const deviceId = await getDeviceId(db);
  const nextToken = newGroupToken();
  const nextGrant = newGroupToken();
  const row = await requireGroup(db, groupId);
  await db.groups.update(groupId, {
    next_token: nextToken,
    next_grant: nextGrant,
    next_call_until: callWindow(),
  });
  try {
    const result = await rotateGroupLink(groupId, credsOf(row), {
      token: nextToken,
      grant: nextGrant,
      deviceId,
    });
    await db.groups.update(groupId, {
      token: nextToken,
      grant: result.pinSet ? nextGrant : null,
      pin_set: result.pinSet,
      next_token: null,
      next_grant: null,
      next_call_until: null,
    });
    return { kind: 'done', pinSet: result.pinSet };
  } catch (error) {
    await callFinished(db, groupId, nextGrant, error);
    const outcome = outcomeOf(error);
    if (outcome.kind === 'link-invalid' || outcome.kind === 'pin-required') {
      // Maybe an earlier try of this same call went through. Settle it.
      const settled = await recoverCredentials(groupId, db);
      if (settled === 'promoted') {
        const pinSet = (await refreshPinState(groupId, db)) ?? false;
        return { kind: 'done', pinSet };
      }
      if (settled === 'unknown') return { kind: 'unreachable' };
    } else if (outcome.kind !== 'unreachable') {
      await db.groups.update(groupId, {
        next_token: null,
        next_grant: null,
        next_call_until: null,
      });
    }
    return outcome;
  }
}

/**
 * Sets the PIN (`currentPin` null) or changes it. Every other device must enter the new PIN.
 * This device keeps a new grant and stays unlocked.
 */
export async function setPin(
  groupId: string,
  currentPin: string | null,
  newPin: string,
  db: BalanceDb = getDb(),
): Promise<SecurityOutcome> {
  const early = await settleFirst(groupId, db);
  if (early !== null) return early;
  const deviceId = await getDeviceId(db);
  const nextGrant = newGroupToken();
  const row = await requireGroup(db, groupId);
  await db.groups.update(groupId, { next_grant: nextGrant, next_call_until: callWindow() });
  try {
    await setGroupPin(groupId, credsOf(row), { currentPin, newPin, grant: nextGrant, deviceId });
    await db.groups.update(groupId, {
      grant: nextGrant,
      pin_set: true,
      next_grant: null,
      next_call_until: null,
    });
    return { kind: 'done', pinSet: true };
  } catch (error) {
    await callFinished(db, groupId, nextGrant, error);
    const outcome = outcomeOf(error);
    if (outcome.kind === 'pin-required') {
      const settled = await recoverCredentials(groupId, db);
      if (settled === 'promoted') return { kind: 'done', pinSet: true };
      if (settled === 'unknown') return { kind: 'unreachable' };
    } else if (outcome.kind !== 'unreachable') {
      await db.groups.update(groupId, { next_grant: null, next_call_until: null });
    }
    return outcome;
  }
}

/** Removes the PIN. No device needs a grant after this. */
export async function removePin(
  groupId: string,
  currentPin: string,
  db: BalanceDb = getDb(),
): Promise<SecurityOutcome> {
  const early = await settleFirst(groupId, db);
  if (early !== null) return early;
  const row = await requireGroup(db, groupId);
  try {
    await removeGroupPin(groupId, credsOf(row), currentPin);
    await db.groups.update(groupId, { grant: null, pin_set: false });
    return { kind: 'done', pinSet: false };
  } catch (error) {
    return outcomeOf(error);
  }
}

/**
 * Sends the PIN for a token and returns the grant this device made, or the outcome when the PIN
 * did not unlock. The caller stores the grant.
 */
export async function unlockWithPin(
  groupId: string,
  token: string,
  pin: string,
  db: BalanceDb = getDb(),
): Promise<{ kind: 'unlocked'; grant: string | null } | SecurityOutcome> {
  const deviceId = await getDeviceId(db);
  const grant = newGroupToken();
  try {
    const result = await unlockGroup(groupId, token, { pin, grant, deviceId });
    return { kind: 'unlocked', grant: result.pinSet ? grant : null };
  } catch (error) {
    return outcomeOf(error);
  }
}

/** Unlocks the stored group of this device after its grant was revoked (PIN change). */
export async function unlockStoredGroup(
  groupId: string,
  pin: string,
  db: BalanceDb = getDb(),
): Promise<SecurityOutcome> {
  const row = await requireGroup(db, groupId);
  const result = await unlockWithPin(groupId, row.token, pin, db);
  if (result.kind !== 'unlocked') return result;
  await db.groups.update(groupId, {
    grant: result.grant,
    pin_set: result.grant !== null,
    next_grant: null,
    next_call_until: null,
  });
  return { kind: 'done', pinSet: result.grant !== null };
}

/** Changes on this device that the server does not have yet (outbox rows that wait). */
export async function countUnsynced(groupId: string, db: BalanceDb = getDb()): Promise<number> {
  return (await loadGroupOutbox(db, groupId)).filter(isWaiting).length;
}

/**
 * "Leave group on this device" (F11): deletes the group row (token and grant), its log, outbox,
 * projections, conflicts, attachments and their files (by `group_id`, review R6), and its sync
 * lock row (R9) from this device, in one transaction. The group stays on the server for the other
 * members. The caller asks for confirmation first.
 */
export async function leaveGroupOnDevice(groupId: string, db: BalanceDb = getDb()): Promise<void> {
  const tables = [
    db.groups,
    db.meta,
    db.events,
    db.outbox,
    db.members,
    db.expenses,
    db.settlements,
    db.presets,
    db.recurring,
    db.categories,
    db.attachments,
    db.blobs,
    db.conflicts,
  ];
  await db.transaction('rw', tables, async () => {
    const expenseIds = (await db.expenses
      .where('[group_id+expense_date]')
      .between([groupId, ''], [groupId, '￿'], true, true)
      .primaryKeys()) as string[];
    await db.blobs.where('group_id').equals(groupId).delete();
    await db.attachments.where('group_id').equals(groupId).delete();
    await db.expenses.bulkDelete(expenseIds);
    await db.settlements
      .where('[group_id+settled_date]')
      .between([groupId, ''], [groupId, '￿'], true, true)
      .delete();
    await db.events
      .where('[group_id+seq]')
      .between([groupId, 0], [groupId, Number.MAX_SAFE_INTEGER], true, true)
      .delete();
    await db.outbox
      .where('[group_id+local_order]')
      .between([groupId, 0], [groupId, Number.MAX_SAFE_INTEGER], true, true)
      .delete();
    for (const table of [db.members, db.presets, db.recurring, db.categories, db.conflicts]) {
      await table.where('group_id').equals(groupId).delete();
    }
    await db.groups.delete(groupId);
    await db.meta.delete(`${LOCK_NAME_PREFIX}${groupId}`);
    await db.meta.delete(`${RATE_NOTICE_KEY_PREFIX}${groupId}`);
    await db.meta.delete(`${IMPORT_JOB_KEY_PREFIX}${groupId}`);
    await db.meta.delete(rateRefusedKey(groupId));
    const active = await db.meta.get(ACTIVE_GROUP_KEY);
    if (active?.value === groupId) await db.meta.delete(ACTIVE_GROUP_KEY);
    const pending = await db.meta.get(PENDING_GROUP_KEY);
    if (pending?.value === groupId) {
      await db.meta.bulkDelete([PENDING_TOKEN_KEY, PENDING_GROUP_KEY, PENDING_GRANT_KEY]);
    }
  });
  // The scan review draft (item names, amounts) lives in session storage, outside the database.
  clearReviewDraft(groupId);
}
