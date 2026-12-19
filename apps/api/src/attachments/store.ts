import { and, count, eq, exists, isNull, lt, not, or, sql } from 'drizzle-orm';
import type { AttachmentMime } from '@balance/schema';
import type { Database } from '../db/client';
import { assertCredentials, lockGroupRow, type RequestCredentials } from '../db/group-security';
import { refuse } from '../http/errors';
import { attachmentObjects, events } from '../db/schema/index';
import { tokenHashesEqual } from '../auth/token';
import type { InstanceGuard } from '../security/instance';
import { checkAttachmentQuota, type GroupQuota } from '../security/quota';
import { objectKey } from '../storage/keys';
import type { ObjectStorage } from '../storage/types';

/**
 * Uploads (D19): reserve the ledger row in one short transaction (credentials again, R2), then put
 * the object outside the lock; a failed put releases the row.
 */

const fileRow = (groupId: string, attachmentId: string) =>
  and(eq(attachmentObjects.groupId, groupId), eq(attachmentObjects.attachmentId, attachmentId));

const namesFile = (file: {
  groupId: string | typeof attachmentObjects.groupId;
  attachmentId: string | typeof attachmentObjects.attachmentId;
}) =>
  and(
    eq(events.groupId, file.groupId),
    eq(events.entityType, 'attachment'),
    eq(events.entityId, file.attachmentId),
  );

/** IDs are never reused. */
export class AttachmentConflictError extends Error {
  constructor() {
    super('Attachment ID is in use with another file');
    this.name = 'AttachmentConflictError';
  }
}

export interface NewAttachment {
  groupId: string;
  attachmentId: string;
  bytes: number;
  sha256: Uint8Array;
  mime: AttachmentMime;
  width: number | null;
  height: number | null;
}

export type ReserveOutcome = 'created' | 'exists';

export interface ReserveDeps {
  quota: Pick<GroupQuota, 'maxAttachmentsPerGroup' | 'maxAttachmentBytesPerGroup'>;
  instance: InstanceGuard;
}

export async function reserveAttachment(
  db: Database,
  file: NewAttachment,
  credentials: RequestCredentials,
  deps: ReserveDeps,
): Promise<ReserveOutcome> {
  const outcome = await db.transaction(async (tx): Promise<ReserveOutcome> => {
    const group = (await lockGroupRow(tx, file.groupId)) ?? refuse('unauthorized');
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

export async function releaseAttachment(
  db: Database,
  groupId: string,
  attachmentId: string,
): Promise<void> {
  await db.delete(attachmentObjects).where(fileRow(groupId, attachmentId));
}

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

export interface AttachmentMeta {
  bytes: number;
  mime: string;
}

/** A removed file answers like an unknown ID (S6). */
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
  /** Younger files are never orphans: their event may still be queued. */
  graceSeconds: number;
  batchSize: number;
  now?: Date;
}

export interface CollectResult {
  checked: number;
  deleted: number;
  /** The object stays until the group is deleted. */
  failed: number;
}

export const ORPHAN_GRACE_SECONDS = 24 * 60 * 60;

/** 30 days to undo a removal (S6); a fixed rule the privacy text names. */
export const REMOVED_ATTACHMENT_RETENTION_SECONDS = 30 * 24 * 60 * 60;

/**
 * Deletes orphans past the grace time and removed files past retention; each under the group row
 * lock, object after commit. Safe to repeat.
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
      // Again under the lock: a push may have named or restored the file.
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
