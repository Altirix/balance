import { createHash } from 'node:crypto';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { groupNameConfirms } from '@balance/schema';
import type { GroupStateLoader } from '../sync/state-loader';
import type { ObjectStorage } from '../storage/types';
import { groupPrefix } from '../storage/keys';
import { refuse } from '../http/errors';
import type { Database, Transaction } from './client';
import {
  assertCredentials,
  hashGroupId,
  isDeletedGroupToken,
  lockGroupRow,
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
  pushSubscriptions,
  recurringBills,
  recurringOccurrences,
} from './schema/index';

/*
 * Group delete and purge (D27, O3), one order for a member delete, the operator and the worker,
 * so no step leaves a readable orphan and every step is safe to repeat after a crash:
 * 1. `markGroupDeleted`, under the row lock: `deleted_at` and the tombstone. Every route answers
 *    410 from this commit on; open streams close.
 * 2-5. `finishGroupPurge`: delete the objects, then every row but the group row, then the
 *    objects again (an upload reserved before step 1 may land after step 2), then the group row.
 * A crash after step 1 leaves a marked row that the worker purges (`pendingPurges`).
 */

/** Tombstone token when the real one is already in another tombstone: no token hashes to it. */
function standInTokenHash(groupIdHash: Uint8Array): Uint8Array {
  return new Uint8Array(
    createHash('sha256').update('balance-tombstone-stand-in:').update(groupIdHash).digest(),
  );
}

/** Step 1, under the row lock. */
export async function markGroupDeleted(tx: Transaction, groupId: string, tokenHash: Uint8Array) {
  await tx
    .update(groups)
    .set({ deletedAt: sql`now()` })
    .where(and(eq(groups.id, groupId), sql`${groups.deletedAt} is null`));
  const groupIdHash = hashGroupId(groupId);
  // An older tombstone may already hold this token (T6).
  const tokenTaken = await isDeletedGroupToken(tx, tokenHash);
  await tx
    .insert(deletedGroups)
    .values({ groupIdHash, tokenHash: tokenTaken ? standInTokenHash(groupIdHash) : tokenHash })
    .onConflictDoNothing({ target: deletedGroups.groupIdHash });
  await notifyGroupChanged(tx, groupId);
}

/** Member delete: credentials again (R2), and the typed name must match. */
export async function deleteGroupByMember(
  db: Database,
  input: {
    groupId: string;
    credentials: RequestCredentials;
    confirmName: string;
    loader: GroupStateLoader;
  },
): Promise<void> {
  await db.transaction(async (tx) => {
    const row = await lockGroupRow(tx, input.groupId);
    if (row === undefined) {
      refuse(
        (await isDeletedGroupToken(tx, input.credentials.tokenHash))
          ? 'group_deleted'
          : 'unauthorized',
      );
    }
    await assertCredentials(tx, input.groupId, row, input.credentials);
    const loaded = await input.loader.load(tx, input.groupId, row.headSeq);
    const name = loaded.state.group?.data.name ?? row.name;
    if (!groupNameConfirms(input.confirmName, name)) refuse('confirmation_mismatch');
    await markGroupDeleted(tx, input.groupId, row.tokenHash);
  });
}

export type OperatorDeleteResult = 'marked' | 'already_marked' | 'not_found';

export async function deleteGroupByOperator(
  db: Database,
  groupId: string,
): Promise<OperatorDeleteResult> {
  return db.transaction((tx) => lockAndMarkDeleted(tx, groupId));
}

export async function lockAndMarkDeleted(
  tx: Transaction,
  groupId: string,
): Promise<OperatorDeleteResult> {
  const row = await lockGroupRow(tx, groupId);
  if (row === undefined) return 'not_found';
  if (row.deletedAt !== null) return 'already_marked';
  await markGroupDeleted(tx, groupId, row.tokenHash);
  return 'marked';
}

/** Every table with a `group_id` (test/db/tables.test.ts), but the log and the group itself. */
export const PURGED_TABLES = [
  attachmentObjects,
  pinGrants,
  pushSubscriptions,
  memberResets,
  memberClaims,
  groupAdmins,
  groupSecurityLog,
  memberLinks,
  devices,
  recurringOccurrences,
  recurringBills,
  // The demo pointer (D36) holds the token of its group: it must not outlive the group.
  demoGroup,
];

const isMarked = (groupId: string) => and(eq(groups.id, groupId), isNotNull(groups.deletedAt));

async function whileMarked(
  db: Database,
  groupId: string,
  work: (tx: Transaction) => Promise<void>,
) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: groups.id })
      .from(groups)
      .where(isMarked(groupId))
      .for('update');
    if (row === undefined) return false;
    // The immutability trigger allows DELETE of events only for this group in this transaction.
    await tx.execute(sql`select set_config('balance.purge_group_id', ${groupId}, true)`);
    await work(tx);
    return true;
  });
}

/** Steps 2-5, safe to repeat concurrently; a storage failure leaves the row for the worker. */
export async function finishGroupPurge(
  db: Database,
  storage: ObjectStorage | null,
  groupId: string,
): Promise<boolean> {
  const [marked] = await db
    .select({ id: groups.id })
    .from(groups)
    .where(isMarked(groupId))
    .limit(1);
  if (marked === undefined) return false;
  const prefix = groupPrefix(groupId);
  await storage?.deleteByPrefix(prefix);
  const purged = await whileMarked(db, groupId, async (tx) => {
    await tx.delete(events).where(eq(events.groupId, groupId));
    for (const table of PURGED_TABLES) await tx.delete(table).where(eq(table.groupId, groupId));
  });
  if (!purged) return false;
  // An object put after the ledger rows went finds no row, and its upload route deletes it.
  await storage?.deleteByPrefix(prefix);
  await whileMarked(db, groupId, async (tx) => {
    await tx.delete(groups).where(isMarked(groupId));
  });
  return true;
}

export async function pendingPurges(db: Database, limit: number): Promise<string[]> {
  const rows = await db
    .select({ id: groups.id })
    .from(groups)
    .where(isNotNull(groups.deletedAt))
    .orderBy(groups.deletedAt)
    .limit(limit);
  return rows.map((r) => r.id);
}
