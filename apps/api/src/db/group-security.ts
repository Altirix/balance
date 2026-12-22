import { createHash } from 'node:crypto';
import { and, asc, count, eq, inArray, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client';
import { deletedGroups, groups, pinGrants, pushSubscriptions } from './schema/index';
import { notifyGroupChanged } from './head-notify';
import { sqlState } from './storable';
import { tokenHashesEqual } from '../auth/token';
import { refuse } from '../http/errors';

/** PIN (D03) and rotation (D26) recheck credentials under the row lock and drop every grant. */

/** Taken first by every change that must not race a rotation, PIN change, delete or append. */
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

export function hashGroupId(groupId: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(groupId.toLowerCase(), 'utf8').digest());
}

async function hasTombstone(db: Pick<Database, 'select'>, match: ReturnType<typeof eq>) {
  const rows = await db
    .select({ one: sql<number>`1` })
    .from(deletedGroups)
    .where(match)
    .limit(1);
  return rows.length > 0;
}

export const isDeletedGroupId = (db: Pick<Database, 'select'>, groupId: string) =>
  hasTombstone(db, eq(deletedGroups.groupIdHash, hashGroupId(groupId)));

/** Read only after the token opened no live group, so a normal request never pays for it. */
export const isDeletedGroupToken = (db: Pick<Database, 'select'>, tokenHash: Uint8Array) =>
  hasTombstone(db, eq(deletedGroups.tokenHash, tokenHash));

export interface RequestCredentials {
  tokenHash: Uint8Array;
  grantHash: Uint8Array | null;
}

type LockedRow = NonNullable<Awaited<ReturnType<typeof lockGroupRow>>>;

/** A rotation, PIN change or delete that committed after `groupAuth` refuses the write (R2). */
export async function assertCredentials(
  tx: Transaction,
  groupId: string,
  row: Pick<LockedRow, 'tokenHash' | 'pinHash' | 'deletedAt'>,
  credentials: RequestCredentials,
): Promise<void> {
  if (!tokenHashesEqual(row.tokenHash, credentials.tokenHash)) refuse('unauthorized');
  if (row.deletedAt !== null) refuse('group_deleted');
  if (row.pinHash === null) return;
  const shown = credentials.grantHash;
  if (shown === null || !(await grantExists(tx, groupId, shown))) refuse('pin_required');
}

/** Only a purge removes a row. */
export async function lockForWrite(
  tx: Transaction,
  groupId: string,
  credentials: RequestCredentials,
): Promise<LockedRow> {
  const row = (await lockGroupRow(tx, groupId)) ?? refuse('group_deleted');
  await assertCredentials(tx, groupId, row, credentials);
  return row;
}

async function lockWithPin(
  tx: Transaction,
  input: { groupId: string; tokenHash: Uint8Array },
  expectedPinHash: string | null | undefined,
): Promise<string | null> {
  const row = await lockGroupRow(tx, input.groupId);
  if (row === undefined || !tokenHashesEqual(row.tokenHash, input.tokenHash)) {
    refuse('unauthorized');
  }
  if (row.deletedAt !== null) refuse('group_deleted');
  if (expectedPinHash !== undefined && row.pinHash !== expectedPinHash) refuse('pin_changed');
  return row.pinHash;
}

/** Grants are keyed by their hash, never the device (R4). */
interface NewGrant {
  deviceId: string;
  grantHash: Uint8Array;
  date: string;
}

/** A request only adds its own grant (R4, R5, R7); at `maxGrants` the oldest go. */
async function putGrant(tx: Transaction, groupId: string, grant: NewGrant, maxGrants: number) {
  if (await grantExists(tx, groupId, grant.grantHash)) return;
  const ofGroup = eq(pinGrants.groupId, groupId);
  const [held] = await tx.select({ n: count() }).from(pinGrants).where(ofGroup);
  const over = (held?.n ?? 0) - maxGrants + 1;
  if (over > 0) {
    const oldest = tx
      .select({ id: pinGrants.id })
      .from(pinGrants)
      .where(ofGroup)
      .orderBy(asc(pinGrants.id))
      .limit(over);
    await tx.delete(pinGrants).where(inArray(pinGrants.id, oldest));
  }
  const { deviceId, grantHash, date } = grant;
  await tx.insert(pinGrants).values({ groupId, deviceId, grantHash, createdOn: date });
}

async function grantExists(tx: Transaction, groupId: string, hash: Uint8Array): Promise<boolean> {
  const [row] = await tx
    .select({ grantHash: pinGrants.grantHash })
    .from(pinGrants)
    .where(and(eq(pinGrants.groupId, groupId), eq(pinGrants.grantHash, hash)))
    .limit(1);
  return row !== undefined && tokenHashesEqual(row.grantHash, hash);
}

/** Notifications end with the access: a device that opens the group again subscribes again. */
async function revokeGrants(tx: Transaction, groupId: string, keep?: NewGrant) {
  await tx.delete(pinGrants).where(eq(pinGrants.groupId, groupId));
  await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.groupId, groupId));
  if (keep !== undefined) await putGrant(tx, groupId, keep, Number.MAX_SAFE_INTEGER);
}

export async function storeUnlock(
  db: Database,
  input: {
    groupId: string;
    tokenHash: Uint8Array;
    verifiedPinHash: string;
    grant: NewGrant;
    maxGrants: number;
  },
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockWithPin(tx, input, input.verifiedPinHash);
    await putGrant(tx, input.groupId, input.grant, input.maxGrants);
    // At the cap the oldest grant was dropped: its open streams check again and close.
    await notifyGroupChanged(tx, input.groupId);
  });
}

/** A null `newPinHash` removes the PIN. */
export async function storePin(
  db: Database,
  input: {
    groupId: string;
    tokenHash: Uint8Array;
    /** The PIN hash the request verified, or null when the group had none. */
    expectedPinHash: string | null;
    newPinHash: string | null;
    grant?: NewGrant;
  },
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockWithPin(tx, input, input.expectedPinHash);
    const { groupId, newPinHash } = input;
    await tx.update(groups).set({ pinHash: newPinHash }).where(eq(groups.id, groupId));
    await revokeGrants(tx, groupId, input.grant);
    await notifyGroupChanged(tx, input.groupId);
  });
}

/** Rotation (D26): the old token stops at the commit; with a PIN the device keeps a new grant. */
export async function rotateToken(
  db: Database,
  input: {
    groupId: string;
    oldTokenHash: Uint8Array;
    newTokenHash: Uint8Array;
    presentedGrantHash: Uint8Array | null;
    grant: NewGrant;
  },
): Promise<{ pinSet: boolean }> {
  return db.transaction(async (tx) => {
    const { groupId } = input;
    const pinHash = await lockWithPin(tx, { groupId, tokenHash: input.oldTokenHash }, undefined);
    const shown = input.presentedGrantHash;
    if (pinHash !== null && (shown === null || !(await grantExists(tx, groupId, shown)))) {
      refuse('pin_required');
    }
    // A deleted group's last token is never reused: late devices keep getting 410 (T6).
    if (await isDeletedGroupToken(tx, input.newTokenHash)) refuse('secret_in_use');
    try {
      await tx.update(groups).set({ tokenHash: input.newTokenHash }).where(eq(groups.id, groupId));
    } catch (err) {
      if (sqlState(err) === '23505') refuse('secret_in_use');
      throw err;
    }
    await revokeGrants(tx, groupId, pinHash === null ? undefined : input.grant);
    await notifyGroupChanged(tx, groupId);
    return { pinSet: pinHash !== null };
  });
}
