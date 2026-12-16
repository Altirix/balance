import { createHash } from 'node:crypto';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { groupNameConfirms } from '@balance/schema';
import type { GroupStateLoader } from '../sync/state-loader';
import type { ObjectStorage } from '../storage/types';
import { groupPrefix } from '../storage/keys';
import type { Database, Transaction } from './client';
import {
  assertCredentials,
  CredentialsChangedError,
  GroupDeletedError,
  type RequestCredentials,
} from './group-security';
import { notifyGroupChanged } from './head-notify';
import {
  attachmentObjects,
  deletedGroups,
  demoGroup,
  devices,
  events,
  groups,
  groupAdmins,
  groupSecurityLog,
  memberClaims,
  memberLinks,
  memberResets,
  pinGrants,
  recurringBills,
  recurringOccurrences,
} from './schema/index';

/**
 * Group delete (D27) and the purge of a deleted group (D27, O3). One order for a member delete
 * and for the retention job of the worker, so that no step can leave a readable orphan and every
 * step is safe to repeat after a crash:
 *
 * | Step | Function | Effect |
 * |---|---|---|
 * | 1 | `markGroupDeleted` | One transaction under the group row lock: `deleted_at` is set and the tombstone is written. Every route answers 410 from this commit on; open streams close. |
 * | 2 | `finishGroupPurge` | Every object under `<groupId>/` is deleted. |
 * | 3 | `finishGroupPurge` | One transaction: every row of the group in every table is deleted, but the group row stays marked. |
 * | 4 | `finishGroupPurge` | The object prefix is deleted again: an upload that was reserved before step 1 may have put its object after step 2. |
 * | 5 | `finishGroupPurge` | The group row is deleted. Only the tombstone is left. |
 *
 * A crash after step 1 leaves a marked row. The worker calls `finishGroupPurge` for every marked
 * row (`pendingPurges`), so the purge always ends. Before step 5 nothing is readable: every route
 * checks the mark. After step 5 nothing is left but two hashes.
 */

/** The typed group name does not confirm the group name. Nothing was changed. */
export class ConfirmationMismatchError extends Error {
  constructor() {
    super('Group name does not match');
    this.name = 'ConfirmationMismatchError';
  }
}

/** SHA-256 of the canonical (lower case) group ID, for the tombstone. */
export function hashGroupId(groupId: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(groupId.toLowerCase(), 'utf8').digest());
}

/**
 * Token hash of a tombstone whose real last token is already in another tombstone: SHA-256 of a
 * fixed label and the group ID hash. A token is 128 random bits and its hash is SHA-256 of the
 * token text, so no token hashes to this value in practice.
 */
function standInTokenHash(groupIdHash: Uint8Array): Uint8Array {
  return new Uint8Array(
    createHash('sha256').update('balance-tombstone-stand-in:').update(groupIdHash).digest(),
  );
}

/** True when a group with this ID was deleted. A create with the ID is refused. */
export async function isDeletedGroupId(
  db: Pick<Database, 'select'>,
  groupId: string,
): Promise<boolean> {
  const rows = await db
    .select({ one: sql<number>`1` })
    .from(deletedGroups)
    .where(eq(deletedGroups.groupIdHash, hashGroupId(groupId)))
    .limit(1);
  return rows.length > 0;
}

/**
 * True when this token hash was the last token of a deleted group. Read only after the token
 * opened no live group, so a normal request never pays for it.
 */
export async function isDeletedGroupToken(
  db: Pick<Database, 'select'>,
  tokenHash: Uint8Array,
): Promise<boolean> {
  const rows = await db
    .select({ one: sql<number>`1` })
    .from(deletedGroups)
    .where(eq(deletedGroups.tokenHash, tokenHash))
    .limit(1);
  return rows.length > 0;
}

/**
 * Step 1. Marks a locked group as deleted and writes its tombstone. The caller holds the group
 * row lock in `tx`. Uses the database clock. A notice makes open streams check again and close.
 */
export async function markGroupDeleted(
  tx: Transaction,
  groupId: string,
  tokenHash: Uint8Array,
): Promise<void> {
  await tx
    .update(groups)
    .set({ deletedAt: sql`now()` })
    .where(and(eq(groups.id, groupId), sql`${groups.deletedAt} is null`));
  const groupIdHash = hashGroupId(groupId);
  // A group made before the M4 review fix may hold the last token of an older deleted group. That
  // token already answers 410 through the older tombstone, so this one keeps the group ID hash
  // with a stand-in token hash that no token can have (T6).
  const tokenTaken = await isDeletedGroupToken(tx, tokenHash);
  await tx
    .insert(deletedGroups)
    .values({ groupIdHash, tokenHash: tokenTaken ? standInTokenHash(groupIdHash) : tokenHash })
    .onConflictDoNothing({ target: deletedGroups.groupIdHash });
  await notifyGroupChanged(tx, groupId);
}

/** Input of `deleteGroupByMember`. */
export interface MemberDeleteInput {
  groupId: string;
  credentials: RequestCredentials;
  /** The group name as the member typed it. */
  confirmName: string;
  /** Source of the current group name: the name can change by `group.updated`. */
  loader: GroupStateLoader;
}

/**
 * Step 1 for a member delete (D27). Under the group row lock it checks again that the token and,
 * when the group has a PIN, the grant of the request still open the group (PIN review, R2), compares the
 * typed name with the current group name, and marks the group. Throws `CredentialsChangedError`,
 * `GrantRevokedError`, `GroupDeletedError`, or `ConfirmationMismatchError`; then nothing changed.
 */
export async function deleteGroupByMember(db: Database, input: MemberDeleteInput): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        tokenHash: groups.tokenHash,
        pinHash: groups.pinHash,
        deletedAt: groups.deletedAt,
        headSeq: groups.headSeq,
        name: groups.name,
      })
      .from(groups)
      .where(eq(groups.id, input.groupId))
      .for('update');
    if (row === undefined) {
      if (await isDeletedGroupToken(tx, input.credentials.tokenHash)) throw new GroupDeletedError();
      throw new CredentialsChangedError();
    }
    await assertCredentials(tx, input.groupId, row, input.credentials);
    const loaded = await input.loader.load(tx, input.groupId, row.headSeq);
    const name = loaded.state.group?.data.name ?? row.name;
    if (!groupNameConfirms(input.confirmName, name)) throw new ConfirmationMismatchError();
    await markGroupDeleted(tx, input.groupId, row.tokenHash);
  });
}

/** What `deleteGroupByOperator` found. */
export type OperatorDeleteResult = 'marked' | 'already_marked' | 'not_found';

/**
 * Step 1 for an operator delete (`balance-admin groups delete`). The operator has database
 * access, so there is no token, grant, or name check. It takes the same row lock and writes the
 * same mark and tombstone as a member delete (`markGroupDeleted`), so every route answers 410 and
 * open streams close from this commit on. The tombstone holds hashes only, so the delete is
 * recorded the same way for both: there is no actor field. `already_marked` means an earlier
 * delete is still waiting for its purge; call `finishGroupPurge` for it. `not_found` means no
 * group row exists (never made, or already purged).
 */
export async function deleteGroupByOperator(
  db: Database,
  groupId: string,
): Promise<OperatorDeleteResult> {
  return db.transaction((tx) => lockAndMarkDeleted(tx, groupId));
}

/**
 * Step 1 with no credential check, inside a transaction that the caller holds: takes the group
 * row lock and marks the group (`markGroupDeleted`). For the operator delete and the demo reset
 * (D36), which already decided that the group goes.
 */
export async function lockAndMarkDeleted(
  tx: Transaction,
  groupId: string,
): Promise<OperatorDeleteResult> {
  const [row] = await tx
    .select({ tokenHash: groups.tokenHash, deletedAt: groups.deletedAt })
    .from(groups)
    .where(eq(groups.id, groupId))
    .for('update');
  if (row === undefined) return 'not_found';
  if (row.deletedAt !== null) return 'already_marked';
  await markGroupDeleted(tx, groupId, row.tokenHash);
  return 'marked';
}

/** Deletes every row of a marked group in every table, but not the group row itself. */
async function purgeGroupRows(tx: Transaction, groupId: string): Promise<void> {
  // The immutability trigger allows DELETE of events only for this group in this transaction.
  await tx.execute(sql`select set_config('balance.purge_group_id', ${groupId}, true)`);
  await tx.delete(events).where(eq(events.groupId, groupId));
  await tx.delete(attachmentObjects).where(eq(attachmentObjects.groupId, groupId));
  await tx.delete(pinGrants).where(eq(pinGrants.groupId, groupId));
  await tx.delete(memberResets).where(eq(memberResets.groupId, groupId));
  await tx.delete(memberClaims).where(eq(memberClaims.groupId, groupId));
  await tx.delete(groupAdmins).where(eq(groupAdmins.groupId, groupId));
  await tx.delete(groupSecurityLog).where(eq(groupSecurityLog.groupId, groupId));
  await tx.delete(memberLinks).where(eq(memberLinks.groupId, groupId));
  await tx.delete(devices).where(eq(devices.groupId, groupId));
  await tx.delete(recurringOccurrences).where(eq(recurringOccurrences.groupId, groupId));
  await tx.delete(recurringBills).where(eq(recurringBills.groupId, groupId));
  // The demo pointer (D36) holds the token of its group: it must not outlive the group.
  await tx.delete(demoGroup).where(eq(demoGroup.groupId, groupId));
}

/** Locks the group row when it is marked deleted. False when it is gone or not marked. */
async function lockMarked(tx: Transaction, groupId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: groups.id })
    .from(groups)
    .where(and(eq(groups.id, groupId), isNotNull(groups.deletedAt)))
    .for('update');
  return row !== undefined;
}

/**
 * Steps 2 to 5: purges a group that `markGroupDeleted` marked. Refuses a group that is not
 * marked, so it can never delete a live group. Safe to call again at any point, and from the API
 * and the worker at once. Throws `StorageError` when the object store fails; the marked row then
 * stays, so the worker tries again. `storage` is null only where no object can exist: tests and
 * tools with no attachment routes, and demo groups (D36), which refuse every upload. Returns
 * false when there was nothing to purge.
 */
export async function finishGroupPurge(
  db: Database,
  storage: ObjectStorage | null,
  groupId: string,
): Promise<boolean> {
  const [marked] = await db
    .select({ id: groups.id })
    .from(groups)
    .where(and(eq(groups.id, groupId), isNotNull(groups.deletedAt)))
    .limit(1);
  if (marked === undefined) return false;
  const prefix = groupPrefix(groupId);
  await storage?.deleteByPrefix(prefix);
  const rowsDeleted = await db.transaction(async (tx) => {
    if (!(await lockMarked(tx, groupId))) return false;
    await purgeGroupRows(tx, groupId);
    return true;
  });
  if (!rowsDeleted) return false;
  // An upload whose ledger row was written before the mark puts its object after the row check
  // of step 1; this second pass, after the ledger rows are gone, removes it. An object put later
  // still finds no ledger row, and the upload route deletes it itself.
  await storage?.deleteByPrefix(prefix);
  await db.transaction(async (tx) => {
    if (!(await lockMarked(tx, groupId))) return;
    await tx.execute(sql`select set_config('balance.purge_group_id', ${groupId}, true)`);
    await tx.delete(groups).where(and(eq(groups.id, groupId), isNotNull(groups.deletedAt)));
  });
  return true;
}

/** IDs of marked groups whose purge has not ended (a crash, or a store failure), oldest first. */
export async function pendingPurges(db: Database, limit: number): Promise<string[]> {
  const rows = await db
    .select({ id: groups.id })
    .from(groups)
    .where(isNotNull(groups.deletedAt))
    .orderBy(groups.deletedAt)
    .limit(limit);
  return rows.map((r) => r.id);
}
