import { and, count, eq, exists, isNull, lt, not, or, sql } from 'drizzle-orm';
import type { AttachmentMime } from '@balance/schema';
import type { Database } from '../db/client';
import { GroupNotFoundError } from '../db/event-store';
import { assertCredentials, type RequestCredentials } from '../db/group-security';
import { attachmentObjects, events } from '../db/schema/index';
import { tokenHashesEqual } from '../auth/token';
import type { InstanceGuard } from '../security/instance';
import { checkAttachmentQuota, type GroupQuota } from '../security/quota';
import { objectKey } from '../storage/keys';
import type { ObjectStorage } from '../storage/types';
import { lockGroupRow } from '../db/group-security';

/**
 * Store functions of attachment files (D19). The order of an upload, in one place:
 *
 * 1. `reserveAttachment`: one short transaction. It locks the group row, checks again that the
 *    credentials of the request still open the group (the body may have taken long, PIN review, R2),
 *    answers a repeat, checks the group and instance limits, and inserts the ledger row.
 * 2. The caller puts the object. If that fails, `releaseAttachment` deletes the row again.
 *
 * The ledger row comes first so that two uploads of one ID can never both write the object (the
 * primary key lets one win), and so that the object store is never called under the row lock: a
 * slow store must not stop the sync of the group.
 */

/** The ledger row of one file. */
const fileRow = (groupId: string, attachmentId: string) =>
  and(eq(attachmentObjects.groupId, groupId), eq(attachmentObjects.attachmentId, attachmentId));

/** Events that name a file: its group and attachment ID, as values or as columns of a query. */
const namesFile = (file: {
  groupId: string | typeof attachmentObjects.groupId;
  attachmentId: string | typeof attachmentObjects.attachmentId;
}) =>
  and(
    eq(events.groupId, file.groupId),
    eq(events.entityType, 'attachment'),
    eq(events.entityId, file.attachmentId),
  );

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
  mime: AttachmentMime;
  /** Null for a PDF. */
  width: number | null;
  height: number | null;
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
    const group = await lockGroupRow(tx, file.groupId);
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
  await db.delete(attachmentObjects).where(fileRow(groupId, attachmentId));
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
    .where(fileRow(groupId, attachmentId))
    .limit(1);
  return rows.length > 0;
}

/** Ledger row that a download needs. */
export interface AttachmentMeta {
  bytes: number;
  mime: string;
}

/**
 * Finds one attachment of a group that is not removed, or null. The group ID comes from the token,
 * never the URL. A removed file is not served (fable review S6): it answers like an unknown ID
 * until a rollback brings the attachment back.
 */
export async function findAttachment(
  db: Database,
  groupId: string,
  attachmentId: string,
): Promise<AttachmentMeta | null> {
  const [row] = await db
    .select({ bytes: attachmentObjects.bytes, mime: attachmentObjects.mime })
    .from(attachmentObjects)
    .where(and(fileRow(groupId, attachmentId), isNull(attachmentObjects.removedAt)));
  return row ?? null;
}

export interface CollectOptions {
  /** A file younger than this many seconds is never an orphan: its event may still be queued. */
  graceSeconds: number;
  /** Most files handled in one call. Call again while `deleted` equals this. */
  batchSize: number;
  now?: Date;
}

export interface CollectResult {
  checked: number;
  deleted: number;
  /** Rows deleted whose object could not be deleted. The object stays until the group is deleted. */
  failed: number;
}

/** Default grace time: 24 hours (02 Architecture section 9). */
export const ORPHAN_GRACE_SECONDS = 24 * 60 * 60;

/**
 * How long the file of a removed attachment is kept: 30 days from its removal (02 Architecture
 * section 9, fable review S6). Long enough to undo a mistaken removal from the activity log; short
 * enough that a removed photo leaves storage and the group quota. A fixed product rule, not a
 * setting: the privacy text names it. A rollback after that time brings back the attachment
 * without its file, and the app shows it as not available.
 */
export const REMOVED_ATTACHMENT_RETENTION_SECONDS = 30 * 24 * 60 * 60;

/**
 * Garbage collection of attachment files (02 Architecture section 9). It deletes two kinds:
 *
 * - An orphan: a file older than the grace time that no event of its group names. Its event never
 *   came: the app closed after the upload, or the push was refused.
 * - A removed file: its attachment has been removed for `REMOVED_ATTACHMENT_RETENTION_SECONDS`
 *   (`removed_at`, fable review S6). Until then a rollback can bring it back.
 *
 * For each file, one transaction locks the group row (so no push runs), checks the rule again, and
 * deletes the ledger row. The object is deleted after the commit, never under the lock. If that
 * fails, the row is already gone and only space is lost, until the group is deleted: `failed`
 * counts those. Safe to run from several workers and to run again.
 */
export async function collectOrphanAttachments(
  db: Database,
  storage: ObjectStorage,
  options: CollectOptions,
): Promise<CollectResult> {
  const now = (options.now ?? new Date()).getTime();
  const cutoff = new Date(now - options.graceSeconds * 1000);
  const removedBefore = new Date(now - REMOVED_ATTACHMENT_RETENTION_SECONDS * 1000);
  const collectable = or(
    and(
      lt(attachmentObjects.createdAt, cutoff),
      not(
        exists(
          db
            .select({ one: sql`1` })
            .from(events)
            .where(namesFile(attachmentObjects)),
        ),
      ),
    ),
    lt(attachmentObjects.removedAt, removedBefore),
  );
  const candidates = await db
    .select({ groupId: attachmentObjects.groupId, attachmentId: attachmentObjects.attachmentId })
    .from(attachmentObjects)
    .where(collectable)
    .orderBy(attachmentObjects.createdAt)
    .limit(options.batchSize);

  const result: CollectResult = { checked: candidates.length, deleted: 0, failed: 0 };
  for (const { groupId, attachmentId } of candidates) {
    const removed = await db.transaction(async (tx) => {
      await lockGroupRow(tx, groupId);
      // Checked again under the lock: a push may have named the file or brought it back.
      const gone = await tx
        .delete(attachmentObjects)
        .where(and(fileRow(groupId, attachmentId), collectable))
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
