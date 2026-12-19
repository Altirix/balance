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

/*
 * Group PIN (D03), link rotation (D26), and "Leave group on this device" (F11). A new token or
 * grant is made here and saved in `next_token` / `next_grant` before the call, so a lost response
 * cannot lose the key: `recoverCredentials` later keeps the pair the server accepts. Nothing here
 * logs or returns a secret to the UI.
 */

/**
 * While the call that sends a new pair may still reach the server, a refusal of the pair proves
 * nothing: the check may have come before the change committed (R8). Twice the API timeout.
 */
export const NEXT_CALL_WINDOW_MS = 2 * API_TIMEOUT_MS;

/** `unreachable`: no answer or a server failure; nothing is lost. */
export type SecurityOutcome =
  | { kind: 'done'; pinSet: boolean }
  | { kind: 'incorrect' }
  | { kind: 'too-many' }
  | { kind: 'unreachable' }
  | { kind: 'link-invalid' }
  | { kind: 'pin-required' }
  | { kind: 'failed' };

type FailureKind = Exclude<SecurityOutcome['kind'], 'done'>;

/** In order. */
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

/** Null when that cannot be known now. */
async function accepted(groupId: string, auth: GroupAuth): Promise<boolean | null> {
  try {
    await getGroup(groupId, auth);
    return true;
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return error.kind === 'http' && error.status < 500 ? false : null;
  }
}

/**
 * Settles a rotation or PIN change whose answer never came: the saved pair is `promoted` when the
 * server takes it, `dropped` when it refuses it after the call window (R8), else kept (`unknown`).
 * The current pair is never dropped.
 */
export async function recoverCredentials(
  groupId: string,
  db: BalanceDb = getDb(),
): Promise<'none' | 'promoted' | 'dropped' | 'unknown'> {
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

/** Keeps the server's `pin_set` on the group row. Quiet on any failure. */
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

/**
 * A change that sends a secret made here: a new link or PIN. `maybeDone`: refusals that may mean
 * an earlier lost try went through, so the saved pair is settled; any other refusal drops it, and
 * no answer keeps it for later.
 */
interface SecretChange {
  next: { next_token?: string; next_grant: string };
  send: (row: GroupRow, deviceId: string) => Promise<{ pin_set: boolean }>;
  applied: (pinSet: boolean) => Partial<GroupRow>;
  maybeDone: readonly FailureKind[];
  pinSetAfterRecovery: () => Promise<boolean>;
}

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
    // The server answered: a refusal of the pair may drop it now. Another tab keeps its window.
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

/**
 * "Get a new link" (D26): the old link stops working for every device; this one keeps its outbox
 * and, with a PIN, a new grant. Safe to call again after a lost answer.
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

/** Sets the PIN (`currentPin` null) or changes it. This device keeps a new grant. */
export async function setPin(
  groupId: string,
  currentPin: string | null,
  newPin: string,
  db: BalanceDb = getDb(),
): Promise<SecurityOutcome> {
  if ((await recoverCredentials(groupId, db)) === 'unknown') return { kind: 'unreachable' };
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

/** No device needs a grant after this. */
export async function removePin(
  groupId: string,
  currentPin: string,
  db: BalanceDb = getDb(),
): Promise<SecurityOutcome> {
  if ((await recoverCredentials(groupId, db)) === 'unknown') return { kind: 'unreachable' };
  const row = await requireGroup(db, groupId);
  try {
    await postToGroup('removePin', groupId, row, { current_pin: currentPin });
    await db.groups.update(groupId, { grant: null, pin_set: false });
    return { kind: 'done', pinSet: false };
  } catch (error) {
    return outcomeOf(error);
  }
}

/** The grant this device made, for the caller to store, or why the PIN did not unlock. */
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

/** After the grant of the stored group was revoked (PIN change). */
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

const GROUP_META_PREFIXES = [
  LOCK_NAME_PREFIX,
  RATE_NOTICE_KEY_PREFIX,
  IMPORT_JOB_KEY_PREFIX,
  RATE_REFUSED_KEY_PREFIX,
];

/**
 * "Leave group on this device" (F11): the group row (token and grant) and every row of the group,
 * its files (R6) and `meta` keys (R9), in one transaction. The group stays on the server.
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
  // The scan review draft lives in session storage, outside the database.
  clearReviewDraft(groupId);
}
