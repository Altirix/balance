import { and, count, eq, ne } from 'drizzle-orm';
import type { Database, Transaction } from './client';
import { groups, pinGrants } from './schema/index';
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

/** The group holds the most grants allowed. */
export class PinDevicesFullError extends Error {
  constructor() {
    super('Too many PIN grants');
    this.name = 'PinDevicesFullError';
  }
}

/** A new token or grant hash is already stored (a collision or a reused value). */
export class SecretInUseError extends Error {
  constructor() {
    super('Secret hash in use');
    this.name = 'SecretInUseError';
  }
}

/** SQLSTATE of a unique violation. */
const UNIQUE_VIOLATION = '23505';

/** Today as `YYYY-MM-DD` in UTC. Grants keep a date only (07 Privacy). */
export function utcDate(at: Date = new Date()): string {
  return at.toISOString().slice(0, 10);
}

/** Locks the group row when the token hash still opens it. Returns its PIN hash. */
async function lockGroup(
  tx: Transaction,
  groupId: string,
  tokenHash: Uint8Array,
): Promise<{ pinHash: string | null }> {
  const [row] = await tx
    .select({ tokenHash: groups.tokenHash, pinHash: groups.pinHash })
    .from(groups)
    .where(eq(groups.id, groupId))
    .for('update');
  if (row === undefined || !tokenHashesEqual(row.tokenHash, tokenHash)) {
    throw new CredentialsChangedError();
  }
  return { pinHash: row.pinHash };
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
export interface NewGrant {
  deviceId: string;
  grantHash: Uint8Array;
  /** `YYYY-MM-DD`. */
  date: string;
}

/**
 * Stores the grant of a device, replacing an earlier grant of the same device ID. Refuses a new
 * device when the group already holds `maxGrants` grants.
 */
async function putGrant(
  tx: Transaction,
  groupId: string,
  grant: NewGrant,
  maxGrants: number,
): Promise<void> {
  const [others] = await tx
    .select({ n: count() })
    .from(pinGrants)
    .where(and(eq(pinGrants.groupId, groupId), ne(pinGrants.deviceId, grant.deviceId)));
  if ((others?.n ?? 0) >= maxGrants) throw new PinDevicesFullError();
  await unique(() =>
    tx
      .insert(pinGrants)
      .values({
        groupId,
        deviceId: grant.deviceId,
        grantHash: grant.grantHash,
        createdOn: grant.date,
      })
      .onConflictDoUpdate({
        target: [pinGrants.groupId, pinGrants.deviceId],
        set: { grantHash: grant.grantHash, createdOn: grant.date },
      }),
  );
}

async function revokeAllGrants(tx: Transaction, groupId: string): Promise<void> {
  await tx.delete(pinGrants).where(eq(pinGrants.groupId, groupId));
}

async function grantExists(tx: Transaction, groupId: string, hash: Uint8Array): Promise<boolean> {
  const [row] = await tx
    .select({ grantHash: pinGrants.grantHash })
    .from(pinGrants)
    .where(and(eq(pinGrants.groupId, groupId), eq(pinGrants.grantHash, hash)))
    .limit(1);
  return row !== undefined && tokenHashesEqual(row.grantHash, hash);
}

/** Input of `storeUnlock`. */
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
  });
}

/** Input of `storePin`. */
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
    // The new PIN has no grants yet, so the cap cannot refuse this one.
    await putGrant(tx, input.groupId, input.grant, Number.MAX_SAFE_INTEGER);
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
  });
}

/** Input of `rotateToken`. */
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
    await unique(() =>
      tx.update(groups).set({ tokenHash: input.newTokenHash }).where(eq(groups.id, input.groupId)),
    );
    await revokeAllGrants(tx, input.groupId);
    if (pinHash !== null) {
      await putGrant(tx, input.groupId, input.grant, Number.MAX_SAFE_INTEGER);
    }
    return { pinSet: pinHash !== null };
  });
}
