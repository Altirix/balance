import {
  API_TIMEOUT_MS,
  ApiError,
  classifyError,
  type ErrorTable,
  getGroup,
  postToGroup,
  type GroupAuth,
} from '../api/client';
import { PENDING_GRANT_KEY, PENDING_GROUP_KEY, PENDING_TOKEN_KEY } from '../app/link-token';
import { ACTIVE_GROUP_KEY, getDeviceId } from '../db/identity';
import { getDb, type BalanceDb, type GroupRow, groupRange } from '../db/store';
import { IMPORT_JOB_KEY_PREFIX } from '../features/import/constants';
import { clearReviewDraft } from '../features/scan/draft-slot';
import {
  LOCK_NAME_PREFIX,
  RATE_NOTICE_KEY_PREFIX,
  RATE_REFUSED_KEY_PREFIX,
} from '../sync/constants';
import { newGroupToken } from './link';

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

/**
 * How long a PIN or link call that sends a new token or grant may still reach the server
 * (PIN review, R8). Until then a refusal of the saved pair does not drop it. Twice the API
 * request timeout, for room on a slow network. After a call with no answer, or a tab that died
 * mid-call, the clean-up of the pair waits this long.
 */
export const NEXT_CALL_WINDOW_MS = 2 * API_TIMEOUT_MS;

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

type FailureKind = Exclude<SecurityOutcome['kind'], 'done'>;

/** API errors in the order they are checked, and what the UI says for each. */
const FAILURES = [
  [(e) => e.kind === 'network' || (e.kind === 'http' && e.status >= 500), 'unreachable'],
  [(e) => e.isPinIncorrect, 'incorrect'],
  [(e) => e.isPinRequired, 'pin-required'],
  [(e) => e.status === 429, 'too-many'],
  [(e) => e.status === 401, 'link-invalid'],
] as const satisfies ErrorTable<FailureKind>;

function outcomeOf(error: unknown): { kind: FailureKind } {
  if (!(error instanceof ApiError)) throw error;
  return { kind: classifyError(error, FAILURES, 'failed') };
}

const NO_NEXT_PAIR = { next_token: null, next_grant: null, next_call_until: null };

async function requireGroup(db: BalanceDb, groupId: string): Promise<GroupRow> {
  const row = await db.groups.get(groupId);
  if (row === undefined) throw new Error('Unknown group');
  return row;
}

/** True when the server accepts these credentials. Null when that cannot be known now. */
async function accepted(groupId: string, auth: GroupAuth): Promise<boolean | null> {
  try {
    await getGroup(groupId, auth);
    return true;
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return error.kind === 'http' && error.status < 500 ? false : null;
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
 * against the server. When it works, it becomes the pair of this device. When the server refuses
 * it, it is dropped, but only when the check was sent after the call that sent the pair finished
 * (R8); else the pair is kept and the result is `unknown`. The current pair is never dropped.
 */
export async function recoverCredentials(
  groupId: string,
  db: BalanceDb = getDb(),
): Promise<RecoverResult> {
  const row = await db.groups.get(groupId);
  const next = { token: row?.next_token ?? null, grant: row?.next_grant ?? null };
  if (row === undefined || (next.token === null && next.grant === null)) return 'none';
  // Read before the check is sent: a call still under way may commit after this check.
  const callMayRun = (row.next_call_until ?? 0) > Date.now();
  const ok = await accepted(groupId, {
    token: next.token ?? row.token,
    grant: next.grant ?? row.grant ?? null,
  });
  if (ok === null || (!ok && callMayRun)) return 'unknown';
  await db.transaction('rw', ['groups'], async (tx) => {
    const current = await tx.groups.get(groupId);
    // Another tab settled it first.
    const same = current?.next_token === row.next_token && current?.next_grant === row.next_grant;
    if (current === undefined || !same) return;
    const promoted = {
      token: next.token ?? current.token,
      grant: next.grant ?? current.grant ?? null,
    };
    await tx.groups.update(groupId, ok ? { ...promoted, ...NO_NEXT_PAIR } : NO_NEXT_PAIR);
  });
  return ok ? 'promoted' : 'dropped';
}

/** Reads `pin_set` from the server and keeps it on the group row. Quiet on any failure. */
export async function refreshPinState(
  groupId: string,
  db: BalanceDb = getDb(),
): Promise<boolean | undefined> {
  const row = await db.groups.get(groupId);
  if (row === undefined) return undefined;
  try {
    const { pin_set } = await getGroup(groupId, row);
    await db.groups.update(groupId, { pin_set });
    return pin_set;
  } catch {
    return row.pin_set;
  }
}

/** One change that sends a secret made on this device: a new link, or a new PIN. */
interface SecretChange {
  /** The new secrets, saved before the call. */
  next: { next_token?: string; next_grant: string };
  send: (row: GroupRow, deviceId: string) => Promise<{ pin_set: boolean }>;
  /** The group row after the server took the change. */
  applied: (pinSet: boolean) => Partial<GroupRow>;
  /** Refusals that may mean an earlier try of this change went through. */
  maybeDone: readonly FailureKind[];
  /** `pin_set` after an earlier try turned out to have gone through. */
  pinSetAfterRecovery: () => Promise<boolean>;
}

/**
 * Saves the new secrets with the call window, sends the change, and keeps the new secrets when
 * the server took them. After a refusal that may come from an earlier lost try, the saved pair is
 * settled; after any other refusal it is dropped. After no answer it stays for later.
 */
async function changeSecret(
  groupId: string,
  db: BalanceDb,
  change: SecretChange,
): Promise<SecurityOutcome> {
  const deviceId = await getDeviceId(db);
  const row = await requireGroup(db, groupId);
  const until = Date.now() + NEXT_CALL_WINDOW_MS;
  await db.groups.update(groupId, { ...change.next, next_call_until: until });
  const clearNext = {
    next_grant: null,
    next_call_until: null,
    ...(change.next.next_token === undefined ? {} : { next_token: null }),
  };
  try {
    const { pin_set: pinSet } = await change.send(row, deviceId);
    await db.groups.update(groupId, { ...change.applied(pinSet), ...clearNext });
    return { kind: 'done', pinSet };
  } catch (error) {
    // The server answered: from now on a refusal of the saved pair may drop it. A newer call
    // (another tab) keeps its own window.
    if (error instanceof ApiError && error.kind !== 'network') {
      await db.transaction('rw', ['groups'], async (tx) => {
        const current = await tx.groups.get(groupId);
        if (current?.next_grant === change.next.next_grant) {
          await tx.groups.update(groupId, { next_call_until: null });
        }
      });
    }
    const outcome = outcomeOf(error);
    if (change.maybeDone.includes(outcome.kind)) {
      const settled = await recoverCredentials(groupId, db);
      if (settled === 'promoted')
        return { kind: 'done', pinSet: await change.pinSetAfterRecovery() };
      if (settled === 'unknown') return { kind: 'unreachable' };
    } else if (outcome.kind !== 'unreachable') {
      await db.groups.update(groupId, clearNext);
    }
    return outcome;
  }
}

/** Settles any waiting pair first. True when that cannot be known now. */
async function unsettled(groupId: string, db: BalanceDb): Promise<boolean> {
  return (await recoverCredentials(groupId, db)) === 'unknown';
}

/**
 * "Get a new link" (D26). The old link stops working at once for every device. This device moves
 * to the new token with its outbox untouched; with a PIN it keeps a new grant and stays unlocked.
 * Safe to call again after a lost answer: when the earlier try went through, that is the result.
 */
export async function rotateLink(
  groupId: string,
  db: BalanceDb = getDb(),
): Promise<SecurityOutcome> {
  const pinSetNow = async () => (await refreshPinState(groupId, db)) ?? false;
  const earlier = await recoverCredentials(groupId, db);
  if (earlier === 'unknown') return { kind: 'unreachable' };
  // The earlier try went through: the link is already new. Do not rotate twice.
  if (earlier === 'promoted') return { kind: 'done', pinSet: await pinSetNow() };
  const token = newGroupToken();
  const grant = newGroupToken();
  return changeSecret(groupId, db, {
    next: { next_token: token, next_grant: grant },
    send: (row, deviceId) =>
      postToGroup('rotateLink', groupId, row, { token, grant, device_id: deviceId }),
    applied: (pinSet) => ({ token, grant: pinSet ? grant : null, pin_set: pinSet }),
    maybeDone: ['link-invalid', 'pin-required'],
    pinSetAfterRecovery: pinSetNow,
  });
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
  if (await unsettled(groupId, db)) return { kind: 'unreachable' };
  const grant = newGroupToken();
  return changeSecret(groupId, db, {
    next: { next_grant: grant },
    send: (row, deviceId) =>
      postToGroup('setPin', groupId, row, {
        current_pin: currentPin,
        new_pin: newPin,
        grant,
        device_id: deviceId,
      }),
    applied: () => ({ grant, pin_set: true }),
    maybeDone: ['pin-required'],
    pinSetAfterRecovery: async () => true,
  });
}

/** Removes the PIN. No device needs a grant after this. */
export async function removePin(
  groupId: string,
  currentPin: string,
  db: BalanceDb = getDb(),
): Promise<SecurityOutcome> {
  if (await unsettled(groupId, db)) return { kind: 'unreachable' };
  const row = await requireGroup(db, groupId);
  try {
    await postToGroup('removePin', groupId, row, { current_pin: currentPin });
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
    const { pin_set: pinSet } = await postToGroup('unlock', groupId, token, {
      pin,
      grant,
      device_id: deviceId,
    });
    return { kind: 'unlocked', grant: pinSet ? grant : null };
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
  const pinSet = result.grant !== null;
  await db.groups.update(groupId, {
    grant: result.grant,
    pin_set: pinSet,
    next_grant: null,
    next_call_until: null,
  });
  return { kind: 'done', pinSet };
}

/** `meta` keys that belong to one group, by prefix. */
const GROUP_META_PREFIXES = [
  LOCK_NAME_PREFIX,
  RATE_NOTICE_KEY_PREFIX,
  IMPORT_JOB_KEY_PREFIX,
  RATE_REFUSED_KEY_PREFIX,
];

/**
 * "Leave group on this device" (F11): deletes the group row (token and grant), its log, outbox,
 * conflicts, attachments and their files (by `group_id`, review R6), and its `meta` rows such as
 * the sync lock (R9), in one transaction. The group stays on the server for the other members.
 * The caller asks for confirmation first.
 */
export async function leaveGroupOnDevice(groupId: string, db: BalanceDb = getDb()): Promise<void> {
  const stores = [
    'groups',
    'meta',
    'events',
    'outbox',
    'attachments',
    'blobs',
    'conflicts',
  ] as const;
  await db.transaction('rw', stores, async (tx) => {
    await tx.blobs.deleteWhere('group_id', groupId);
    await tx.attachments.deleteWhere('group_id', groupId);
    await tx.events.deleteWhere('[group_id+seq]', groupRange(groupId));
    await tx.outbox.deleteWhere('[group_id+local_order]', groupRange(groupId));
    await tx.conflicts.deleteWhere('group_id', groupId);
    await tx.groups.delete(groupId);
    await tx.meta.bulkDelete(GROUP_META_PREFIXES.map((prefix) => `${prefix}${groupId}`));
    if ((await tx.meta.get(ACTIVE_GROUP_KEY))?.value === groupId) {
      await tx.meta.delete(ACTIVE_GROUP_KEY);
    }
    if ((await tx.meta.get(PENDING_GROUP_KEY))?.value === groupId) {
      await tx.meta.bulkDelete([PENDING_TOKEN_KEY, PENDING_GROUP_KEY, PENDING_GRANT_KEY]);
    }
  });
  // The scan review draft (item names, amounts) lives in session storage, outside the database.
  clearReviewDraft(groupId);
}
