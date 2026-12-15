import { and, asc, count, eq, inArray, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client';
import { deletedGroups, groups, pinGrants } from './schema/index';
import { notifyGroupChanged } from './head-notify';
import { sqlState } from './storable';
import { tokenHashesEqual } from '../auth/token';

/**
 * Store functions of the group PIN (D03) and link rotation (D26). Each change runs in one
 * transaction that locks the group row and checks again that the credentials of the request
 * still hold: the token hash it came with, and the PIN hash it verified. So a change that raced
 * with another one (a rotation, a PIN change) fails cleanly instead of using stale credentials.
 * Every change of the PIN or the token deletes every PIN grant of the group in the same
 * transaction. No function here takes or returns a raw token, grant, or PIN: only hashes.
 */

/** The token of the request no longer opens the group (rotated or purged meanwhile). */
export class CredentialsChangedError extends Error {
  constructor() {
    super('Group credentials changed');
    this.name = 'CredentialsChangedError';
  }
}

/**
 * The group is deleted (D27, O3): its row is marked or already gone and a tombstone holds the
 * token hash of the request. Routes answer 410 `group_deleted`.
 */
export class GroupDeletedError extends Error {
  constructor() {
    super('Group deleted');
    this.name = 'GroupDeletedError';
  }
}

/** The PIN changed between the check and the write. */
export class PinChangedError extends Error {
  constructor() {
    super('Group PIN changed');
    this.name = 'PinChangedError';
  }
}

/** The grant of the request was revoked between the check and the write. */
export class GrantRevokedError extends Error {
  constructor() {
    super('PIN grant revoked');
    this.name = 'GrantRevokedError';
  }
}

/** A new token hash is already stored (a collision or a reused value). */
export class SecretInUseError extends Error {
  constructor() {
    super('Secret hash in use');
    this.name = 'SecretInUseError';
  }
}

const UNIQUE_VIOLATION = '23505';

/**
 * Locks the row of a group for the rest of the transaction and reads it. Every change that must
 * not race a link rotation, a PIN change, a delete or another append takes this lock first.
 */
export async function lockGroupRow(tx: Pick<Transaction, 'select'>, groupId: string) {
  const [row] = await tx
    .select({
      tokenHash: groups.tokenHash,
      pinHash: groups.pinHash,
      deletedAt: groups.deletedAt,
      headSeq: groups.headSeq,
      name: groups.name,
      storageBytes: groups.storageBytes,
    })
    .from(groups)
    .where(eq(groups.id, groupId))
    .for('update');
  return row;
}

/** Locks the group row when the token hash still opens it. Returns its PIN hash. */
async function lockGroup(
  tx: Transaction,
  groupId: string,
  tokenHash: Uint8Array,
): Promise<{ pinHash: string | null }> {
  const row = await lockGroupRow(tx, groupId);
  if (row === undefined || !tokenHashesEqual(row.tokenHash, tokenHash)) {
    throw new CredentialsChangedError();
  }
  if (row.deletedAt !== null) throw new GroupDeletedError();
  return { pinHash: row.pinHash };
}

/** Credentials of a client request, as hashes, that a write checks again under the row lock. */
export interface RequestCredentials {
  /** SHA-256 of the Bearer token of the request. */
  tokenHash: Uint8Array;
  /** SHA-256 of the PIN grant of the request, or null when it showed none. */
  grantHash: Uint8Array | null;
}

/**
 * Checks, with the group row already locked by the caller, that the credentials of a request
 * still open the group (PIN review, R2): the token hash is the stored one, and when the group has a
 * PIN, the grant is still stored. A rotation or a PIN change that committed after the request
 * passed `groupAuth` makes it fail like `lockGroup` does. `row` is the locked group row. A group
 * delete that committed meanwhile (D27, O3) makes it throw `GroupDeletedError`, so nothing is
 * stored in a group that is being purged. `deletedAt` is required so that no caller forgets it.
 */
export async function assertCredentials(
  tx: Transaction,
  groupId: string,
  row: { tokenHash: Uint8Array; pinHash: string | null; deletedAt: Date | null },
  credentials: RequestCredentials,
): Promise<void> {
  if (!tokenHashesEqual(row.tokenHash, credentials.tokenHash)) {
    throw new CredentialsChangedError();
  }
  if (row.deletedAt !== null) throw new GroupDeletedError();
  if (row.pinHash === null) return;
  const shown = credentials.grantHash;
  if (shown === null || !(await grantExists(tx, groupId, shown))) throw new GrantRevokedError();
}

/** Runs a statement and turns a unique violation into `SecretInUseError`. */
async function unique<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (sqlState(err) === UNIQUE_VIOLATION) throw new SecretInUseError();
    throw err;
  }
}

/** A grant to store for one device. */
interface NewGrant {
  /** Device that asked. Information only: grants are keyed by their hash (PIN review, R4). */
  deviceId: string;
  grantHash: Uint8Array;
  /** `YYYY-MM-DD`. */
  date: string;
}

/**
 * Stores a grant (PIN review, R4, R5, R7). Grants are keyed by (group, grant hash), so a request can
 * only add its own grant: it never replaces the grant of another device, whatever device ID it
 * sends. A retry with the same grant changes nothing. At `maxGrants` the oldest grants of the
 * group are dropped to make room; those devices must enter the PIN again. Only a holder of the
 * token and the right PIN gets here, under the PIN check budget.
 */
async function putGrant(
  tx: Transaction,
  groupId: string,
  grant: NewGrant,
  maxGrants: number,
): Promise<void> {
  if (await grantExists(tx, groupId, grant.grantHash)) return;
  const [held] = await tx
    .select({ n: count() })
    .from(pinGrants)
    .where(eq(pinGrants.groupId, groupId));
  const over = (held?.n ?? 0) - maxGrants + 1;
  if (over > 0) {
    const oldest = tx
      .select({ id: pinGrants.id })
      .from(pinGrants)
      .where(eq(pinGrants.groupId, groupId))
      .orderBy(asc(pinGrants.id))
      .limit(over);
    await tx.delete(pinGrants).where(inArray(pinGrants.id, oldest));
  }
  await tx.insert(pinGrants).values({
    groupId,
    deviceId: grant.deviceId,
    grantHash: grant.grantHash,
    createdOn: grant.date,
  });
}

async function revokeAllGrants(tx: Transaction, groupId: string): Promise<void> {
  await tx.delete(pinGrants).where(eq(pinGrants.groupId, groupId));
}

/** True when the group stores a grant with this hash. Constant-time compare of the hash. */
async function grantExists(tx: Transaction, groupId: string, hash: Uint8Array): Promise<boolean> {
  const [row] = await tx
    .select({ grantHash: pinGrants.grantHash })
    .from(pinGrants)
    .where(and(eq(pinGrants.groupId, groupId), eq(pinGrants.grantHash, hash)))
    .limit(1);
  return row !== undefined && tokenHashesEqual(row.grantHash, hash);
}

export interface UnlockInput {
  groupId: string;
  tokenHash: Uint8Array;
  /** The PIN hash the PIN was verified against. */
  verifiedPinHash: string;
  grant: NewGrant;
  maxGrants: number;
}

/** Stores the grant of a device after a right PIN. */
export async function storeUnlock(db: Database, input: UnlockInput): Promise<void> {
  await db.transaction(async (tx) => {
    const { pinHash } = await lockGroup(tx, input.groupId, input.tokenHash);
    if (pinHash !== input.verifiedPinHash) throw new PinChangedError();
    await putGrant(tx, input.groupId, input.grant, input.maxGrants);
    // At the cap the oldest grant was dropped: its open streams check again and close.
    await notifyGroupChanged(tx, input.groupId);
  });
}

export interface SetPinInput {
  groupId: string;
  tokenHash: Uint8Array;
  /** The PIN hash the request saw: the one it verified, or null when the group had no PIN. */
  expectedPinHash: string | null;
  newPinHash: string;
  /** The grant of the device that sets the PIN: it stays unlocked. */
  grant: NewGrant;
}

/** Sets or changes the PIN. Revokes every grant, then stores the grant of this device. */
export async function storePin(db: Database, input: SetPinInput): Promise<void> {
  await db.transaction(async (tx) => {
    const { pinHash } = await lockGroup(tx, input.groupId, input.tokenHash);
    if (pinHash !== input.expectedPinHash) throw new PinChangedError();
    await tx.update(groups).set({ pinHash: input.newPinHash }).where(eq(groups.id, input.groupId));
    await revokeAllGrants(tx, input.groupId);
    // The new PIN has no grants yet, so the cap drops nothing.
    await putGrant(tx, input.groupId, input.grant, Number.MAX_SAFE_INTEGER);
    // Open streams check their grant again and close when it was revoked.
    await notifyGroupChanged(tx, input.groupId);
  });
}

/** Removes the PIN and revokes every grant. */
export async function removePin(
  db: Database,
  input: { groupId: string; tokenHash: Uint8Array; verifiedPinHash: string },
): Promise<void> {
  await db.transaction(async (tx) => {
    const { pinHash } = await lockGroup(tx, input.groupId, input.tokenHash);
    if (pinHash !== input.verifiedPinHash) throw new PinChangedError();
    await tx.update(groups).set({ pinHash: null }).where(eq(groups.id, input.groupId));
    await revokeAllGrants(tx, input.groupId);
    await notifyGroupChanged(tx, input.groupId);
  });
}

export interface RotateInput {
  groupId: string;
  /** Hash of the token the request came with. */
  oldTokenHash: Uint8Array;
  newTokenHash: Uint8Array;
  /** Hash of the valid grant of the request, or null when the group had no PIN at auth. */
  presentedGrantHash: Uint8Array | null;
  /** The grant of the rotating device, stored when the group has a PIN. */
  grant: NewGrant;
}

/**
 * Replaces the token hash (D26) in one transaction: the old token stops working for every device
 * at the commit. Revokes every grant; when the group has a PIN, stores the new grant of the
 * rotating device so it stays unlocked. Returns whether the group has a PIN.
 */
export async function rotateToken(db: Database, input: RotateInput): Promise<{ pinSet: boolean }> {
  return db.transaction(async (tx) => {
    const { pinHash } = await lockGroup(tx, input.groupId, input.oldTokenHash);
    if (pinHash !== null) {
      // A PIN set or changed after auth revoked the grant the request showed, if any.
      const shown = input.presentedGrantHash;
      if (shown === null || !(await grantExists(tx, input.groupId, shown))) {
        throw new GrantRevokedError();
      }
    }
    // The last token of a deleted group is never used again (M4 security review, T6): its
    // late devices must keep getting 410. Same answer as a token of a live group.
    const tombstoned = await tx
      .select({ one: sql<number>`1` })
      .from(deletedGroups)
      .where(eq(deletedGroups.tokenHash, input.newTokenHash))
      .limit(1);
    if (tombstoned.length > 0) throw new SecretInUseError();
    await unique(() =>
      tx.update(groups).set({ tokenHash: input.newTokenHash }).where(eq(groups.id, input.groupId)),
    );
    await revokeAllGrants(tx, input.groupId);
    if (pinHash !== null) {
      await putGrant(tx, input.groupId, input.grant, Number.MAX_SAFE_INTEGER);
    }
    // Open streams of the old link check again and close.
    await notifyGroupChanged(tx, input.groupId);
    return { pinSet: pinHash !== null };
  });
}
