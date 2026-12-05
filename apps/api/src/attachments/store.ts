import { and, count, eq, exists, lt, not, sql } from 'drizzle-orm';
import type { Database } from '../db/client';
import { GroupNotFoundError } from '../db/event-store';
import { finishGroupPurge, markGroupDeleted } from '../db/group-delete';
import { assertCredentials, type RequestCredentials } from '../db/group-security';
import { attachmentObjects, events, groups } from '../db/schema/index';
import { tokenHashesEqual } from '../auth/token';
import type { InstanceGuard } from '../security/instance';
import { checkAttachmentQuota, type GroupQuota } from '../security/quota';
import { objectKey } from '../storage/keys';
import type { ObjectStorage } from '../storage/types';

/**
 * Store functions of attachment files (D19, M3-09). The order of an upload, in one place:
 *
 * 1. `reserveAttachment`: one short transaction. It locks the group row, checks again that the
 *    credentials of the request still open the group (the body may have taken long, M2-14 R2),
 *    answers a repeat, checks the group and instance limits, and inserts the ledger row.
 * 2. The caller puts the object. If that fails, `releaseAttachment` deletes the row again.
 *
 * The ledger row comes first so that two uploads of one ID can never both write the object (the
 * primary key lets one win), and so that the object store is never called under the row lock: a
 * slow store must not stop the sync of the group.
 */

/** The attachment ID holds a file with another hash. IDs are never reused. */
export class AttachmentConflictError extends Error {
  constructor() {
    super('Attachment ID is in use with another file');
    this.name = 'AttachmentConflictError';
  }
}

/** What the upload route has checked about the file before the reservation. */
export interface NewAttachment {
  groupId: string;
  attachmentId: string;
  bytes: number;
  sha256: Uint8Array;
  mime: 'image/webp' | 'image/jpeg';
  width: number;
  height: number;
}

/** `created`: a new row. `exists`: the same file was stored before. */
export type ReserveOutcome = 'created' | 'exists';

/** Limits and guards that a reservation needs. */
export interface ReserveDeps {
  quota: Pick<GroupQuota, 'maxAttachmentsPerGroup' | 'maxAttachmentBytesPerGroup'>;
  instance: InstanceGuard;
}

/** Reserves the ledger row of an upload. Throws the errors that the route maps to responses. */
export async function reserveAttachment(
  db: Database,
  file: NewAttachment,
  credentials: RequestCredentials,
  deps: ReserveDeps,
): Promise<ReserveOutcome> {
  const outcome = await db.transaction(async (tx): Promise<ReserveOutcome> => {
    const [group] = await tx
      .select({ tokenHash: groups.tokenHash, pinHash: groups.pinHash, deletedAt: groups.deletedAt })
      .from(groups)
      .where(eq(groups.id, file.groupId))
      .for('update');
    if (group === undefined) throw new GroupNotFoundError();
    await assertCredentials(tx, file.groupId, group, credentials);

    const [known] = await tx
      .select({ sha256: attachmentObjects.sha256 })
      .from(attachmentObjects)
      .where(
        and(
          eq(attachmentObjects.groupId, file.groupId),
          eq(attachmentObjects.attachmentId, file.attachmentId),
        ),
      );
    if (known !== undefined) {
      if (tokenHashesEqual(known.sha256, file.sha256)) return 'exists';
      throw new AttachmentConflictError();
    }

    const [usage] = await tx
      .select({
        files: count(),
        bytes: sql<string>`coalesce(sum(${attachmentObjects.bytes}), 0)::text`,
      })
      .from(attachmentObjects)
      .where(eq(attachmentObjects.groupId, file.groupId));
    checkAttachmentQuota(
      deps.quota,
      { files: usage?.files ?? 0, bytes: Number(usage?.bytes ?? 0) },
      file.bytes,
    );
    await deps.instance.assertCanStoreAttachment(tx, file.bytes);

    await tx.insert(attachmentObjects).values({
      groupId: file.groupId,
      attachmentId: file.attachmentId,
      bytes: file.bytes,
      sha256: file.sha256,
      mime: file.mime,
      width: file.width,
      height: file.height,
    });
    return 'created';
  });
  if (outcome === 'created')
    deps.instance.recordCommitted({ groups: 0, bytes: 0, attachmentBytes: file.bytes });
  return outcome;
}

/** Deletes the ledger row of a reservation whose object could not be stored. */
export async function releaseAttachment(
  db: Database,
  groupId: string,
  attachmentId: string,
): Promise<void> {
  await db
    .delete(attachmentObjects)
    .where(
      and(eq(attachmentObjects.groupId, groupId), eq(attachmentObjects.attachmentId, attachmentId)),
    );
}

/** True when the ledger still holds the row (the group or the file was not deleted meanwhile). */
export async function attachmentRowExists(
  db: Database,
  groupId: string,
  attachmentId: string,
): Promise<boolean> {
  const rows = await db
    .select({ n: sql<number>`1` })
    .from(attachmentObjects)
    .where(
      and(eq(attachmentObjects.groupId, groupId), eq(attachmentObjects.attachmentId, attachmentId)),
    )
    .limit(1);
  return rows.length > 0;
}

/** Ledger row that a download needs. */
export interface AttachmentMeta {
  bytes: number;
  mime: string;
}

/** Finds one attachment of a group, or null. The group ID comes from the token, never the URL. */
export async function findAttachment(
  db: Database,
  groupId: string,
  attachmentId: string,
): Promise<AttachmentMeta | null> {
  const [row] = await db
    .select({ bytes: attachmentObjects.bytes, mime: attachmentObjects.mime })
    .from(attachmentObjects)
    .where(
      and(eq(attachmentObjects.groupId, groupId), eq(attachmentObjects.attachmentId, attachmentId)),
    );
  return row ?? null;
}

/** Settings of `collectOrphanAttachments`. */
export interface CollectOptions {
  /** A file younger than this many seconds is never an orphan: its event may still be queued. */
  graceSeconds: number;
  /** Most files handled in one call. Call again while `deleted` equals this. */
  batchSize: number;
  /** Clock, for tests. */
  now?: Date;
}

/** What `collectOrphanAttachments` did. */
export interface CollectResult {
  /** Orphans found in this call. */
  checked: number;
  /** Ledger rows deleted. */
  deleted: number;
  /** Rows deleted whose object could not be deleted. The object stays until the group is deleted. */
  failed: number;
}

/** Default grace time: 24 hours (02 Architecture section 6b). */
export const ORPHAN_GRACE_SECONDS = 24 * 60 * 60;

/**
 * Garbage collection of orphan attachment files (02 Architecture section 6b). An orphan is a
 * file that is older than the grace time and that no `attachment.added` event of its group
 * names. It is a file whose event never came: the app closed after the upload, or the push was
 * refused. A file of a removed attachment has an event, so it is never collected: removal keeps
 * the object, and a rollback can restore it. Only a group delete removes it.
 *
 * For each orphan, one transaction locks the group row (so no push runs), checks again that no
 * event names the file, and deletes the ledger row. The object is deleted after the commit, never
 * under the lock. If that fails, the row is already gone and only space is lost, until the group
 * is deleted: `failed` counts those. Safe to run from several workers and to run again.
 */
export async function collectOrphanAttachments(
  db: Database,
  storage: ObjectStorage,
  options: CollectOptions,
): Promise<CollectResult> {
  const cutoff = new Date((options.now ?? new Date()).getTime() - options.graceSeconds * 1000);
  const named = (
    groupId: typeof attachmentObjects.groupId,
    id: typeof attachmentObjects.attachmentId,
  ) =>
    exists(
      db
        .select({ one: sql`1` })
        .from(events)
        .where(
          and(
            eq(events.groupId, groupId),
            eq(events.entityType, 'attachment'),
            eq(events.entityId, id),
          ),
        ),
    );
  const candidates = await db
    .select({ groupId: attachmentObjects.groupId, attachmentId: attachmentObjects.attachmentId })
    .from(attachmentObjects)
    .where(
      and(
        lt(attachmentObjects.createdAt, cutoff),
        not(named(attachmentObjects.groupId, attachmentObjects.attachmentId)),
      ),
    )
    .orderBy(attachmentObjects.createdAt)
    .limit(options.batchSize);

  const result: CollectResult = { checked: candidates.length, deleted: 0, failed: 0 };
  for (const { groupId, attachmentId } of candidates) {
    const removed = await db.transaction(async (tx) => {
      await tx.select({ id: groups.id }).from(groups).where(eq(groups.id, groupId)).for('update');
      const [still] = await tx
        .select({ one: sql<number>`1` })
        .from(events)
        .where(
          and(
            eq(events.groupId, groupId),
            eq(events.entityType, 'attachment'),
            eq(events.entityId, attachmentId),
          ),
        )
        .limit(1);
      if (still !== undefined) return false;
      const gone = await tx
        .delete(attachmentObjects)
        .where(
          and(
            eq(attachmentObjects.groupId, groupId),
            eq(attachmentObjects.attachmentId, attachmentId),
            lt(attachmentObjects.createdAt, cutoff),
          ),
        )
        .returning({ id: attachmentObjects.attachmentId });
      return gone.length > 0;
    });
    if (!removed) continue;
    result.deleted += 1;
    try {
      await storage.delete(objectKey(groupId, attachmentId));
    } catch {
      result.failed += 1;
    }
  }
  return result;
}

/**
 * Deletes a group and all its attachment files (D27) in the crash-safe order of
 * `db/group-delete.ts`: mark the group and write its tombstone, delete the objects, delete the
 * rows, delete the objects again, delete the group row. When the object store fails, this throws
 * and the group stays marked (every route answers 410); call it again, or let the worker finish
 * it. For tools and tests: a member delete goes through `deleteGroupByMember`. Returns whether a
 * group was purged.
 */
export async function purgeGroupAndObjects(
  db: Database,
  storage: ObjectStorage,
  groupId: string,
): Promise<boolean> {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ tokenHash: groups.tokenHash })
      .from(groups)
      .where(eq(groups.id, groupId))
      .for('update');
    if (row !== undefined) await markGroupDeleted(tx, groupId, row.tokenHash);
  });
  return finishGroupPurge(db, storage, groupId);
}
