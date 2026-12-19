import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { MAX_ATTACHMENTS_PER_OWNER, type ClientEvent } from '@balance/schema';
import { revisionsOf, type ProjectionState } from '@balance/core';
import { tokenHashesEqual } from '../auth/token';
import type { Transaction } from '../db/client';
import { attachmentObjects } from '../db/schema/index';

/** Fixed reason of a push result for an `attachment.added` whose file is not stored (S5). */
export const ATTACHMENT_MISSING_REASON =
  'The server does not hold this file. Upload it again, then send the event again.';

/** Fixed reason of a push result for an `attachment.added` over the photo limit of its owner. */
export const ATTACHMENT_LIMIT_REASON = `An expense or settlement holds at most ${MAX_ATTACHMENTS_PER_OWNER} photos.`;

/** Fixed reason of a push result for an `attachment.added` inside an import batch (M5 review, U5). */
export const ATTACHMENT_IN_BATCH_REASON = 'An import batch holds no photos.';

/**
 * True when `e` is an `attachment.added` inside an import batch (M5 security review, U5). An
 * import holds no photos, and staged events are not counted by the photo limit, so the server
 * refuses them (push code `BATCH_INVALID`). An API rule, like the photo limit.
 */
export function attachmentInBatch(e: ClientEvent): boolean {
  return e.type === 'attachment.added' && e.batch_id !== null;
}

/** Photos of one owner that are not removed. Stops counting at `MAX_ATTACHMENTS_PER_OWNER`. */
function ownerPhotos(state: ProjectionState, ownerType: string, ownerId: string): number {
  let count = 0;
  for (const record of Object.values(state.attachments)) {
    if (record.removed) continue;
    if (record.data.owner_type !== ownerType) continue;
    if (record.data.owner_id !== ownerId) continue;
    count += 1;
    if (count >= MAX_ATTACHMENTS_PER_OWNER) break;
  }
  return count;
}

/**
 * True when `e` would put a photo on an owner that already holds `MAX_ATTACHMENTS_PER_OWNER`
 * photos that are not removed:
 * - an `attachment.added`;
 * - an `entity.rolled_back` of a removed attachment to a version where it was not removed, which
 *   brings the photo back (M5 security review, U5).
 * `state` is the working state of the push, so photos added earlier in the same push count. This
 * is an API rule, not a projection rule: a fold must still read a log that an older server
 * accepted. Staged batch events are not counted: the server refuses a photo in a batch
 * (`attachmentInBatch`).
 */
export function ownerPhotoLimitReached(state: ProjectionState, e: ClientEvent): boolean {
  if (e.type === 'attachment.added') {
    const { owner_type: type, owner_id: id } = e.payload;
    return ownerPhotos(state, type, id) >= MAX_ATTACHMENTS_PER_OWNER;
  }
  if (e.type !== 'entity.rolled_back' || e.entity_type !== 'attachment') return false;
  const now = state.attachments[e.entity_id];
  if (now === undefined || !now.removed) return false;
  const target = e.payload.target_event_id;
  const restored = revisionsOf(state, e.entity_id).find(
    (r) => r.direct && r.record.lastEventId === target,
  );
  // An unknown target is the fold's to refuse (ROLLBACK_TARGET_INVALID).
  if (restored === undefined || ('removed' in restored.record && restored.record.removed)) {
    return false;
  }
  const { owner_type: type, owner_id: id } = now.data;
  return ownerPhotos(state, type, id) >= MAX_ATTACHMENTS_PER_OWNER;
}

/** The file facts of an `attachment.added`, or null for any other event. */
function fileOf(e: ClientEvent): { id: string; sha256: string } | null {
  if (e.type !== 'attachment.added') return null;
  return { id: e.entity_id, sha256: e.payload.sha256 };
}

/**
 * IDs of the `attachment.added` events in `clientEvents` whose file the group does not hold: no
 * ledger row of the group has the attachment ID (the entity ID of the event) with the same
 * SHA-256 (M3 security review, S5). Run it inside the append transaction, after the group row
 * lock: the orphan clean up takes the same lock before it deletes a row, so a file that is found
 * here stays until the event is committed, and the clean up then keeps it.
 */
export async function missingAttachmentEvents(
  tx: Transaction,
  groupId: string,
  clientEvents: readonly ClientEvent[],
): Promise<Set<string>> {
  const wanted = new Map<string, { id: string; sha256: string }>();
  for (const e of clientEvents) {
    const file = fileOf(e);
    if (file !== null) wanted.set(e.id, file);
  }
  const missing = new Set<string>();
  if (wanted.size === 0) return missing;
  const ids = [...new Set([...wanted.values()].map((w) => w.id))];
  const rows = await tx
    .select({ id: attachmentObjects.attachmentId, sha256: attachmentObjects.sha256 })
    .from(attachmentObjects)
    .where(
      and(eq(attachmentObjects.groupId, groupId), inArray(attachmentObjects.attachmentId, ids)),
    );
  const stored = new Map(rows.map((r) => [r.id, r.sha256]));
  for (const [eventId, file] of wanted) {
    const sha = stored.get(file.id);
    const same = sha !== undefined && tokenHashesEqual(sha, Buffer.from(file.sha256, 'hex'));
    if (!same) missing.add(eventId);
  }
  return missing;
}

/**
 * Keeps `removed_at` of the ledger in step with the attachments that the inserted events touched
 * (fable review S6): set when the attachment is removed in `state` (an `attachment.removed`, or a
 * rollback to a removed version), cleared when it is not (a rollback that brings it back). A row
 * that is already marked keeps its time, so a later event of a removed attachment does not extend
 * the retention. A file the clean up already took has no row and stays gone. Run it inside the
 * append transaction, under the group row lock, with the state after the push.
 */
export async function markRemovedAttachments(
  tx: Transaction,
  groupId: string,
  inserted: readonly Pick<ClientEvent, 'entity_type' | 'entity_id'>[],
  state: ProjectionState,
): Promise<void> {
  const removed: string[] = [];
  const live: string[] = [];
  for (const id of new Set(
    inserted.flatMap((e) => (e.entity_type === 'attachment' ? [e.entity_id] : [])),
  )) {
    const record = state.attachments[id];
    if (record === undefined) continue;
    (record.removed ? removed : live).push(id);
  }
  const ofGroup = (ids: string[]) =>
    and(eq(attachmentObjects.groupId, groupId), inArray(attachmentObjects.attachmentId, ids));
  if (removed.length > 0) {
    await tx
      .update(attachmentObjects)
      .set({ removedAt: sql`now()` })
      .where(and(ofGroup(removed), isNull(attachmentObjects.removedAt)));
  }
  if (live.length > 0) {
    await tx.update(attachmentObjects).set({ removedAt: null }).where(ofGroup(live));
  }
}
