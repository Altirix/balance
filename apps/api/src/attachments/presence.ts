import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { MAX_ATTACHMENTS_PER_OWNER, type ClientEvent } from '@balance/schema';
import { revisionsOf, type ProjectionState } from '@balance/core';
import { tokenHashesEqual } from '../auth/token';
import type { Transaction } from '../db/client';
import { attachmentObjects } from '../db/schema/index';

export const ATTACHMENT_MISSING_REASON =
  'The server does not hold this file. Upload it again, then send the event again.';

export const ATTACHMENT_LIMIT_REASON = `An expense or settlement holds at most ${MAX_ATTACHMENTS_PER_OWNER} photos.`;

export const ATTACHMENT_IN_BATCH_REASON = 'An import batch holds no photos.';

/** Imports hold no photos, and staged events escape the photo limit (U5). */
export function attachmentInBatch(e: ClientEvent): boolean {
  return e.type === 'attachment.added' && e.batch_id !== null;
}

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
 * An add, or a rollback that brings a removed photo back (U5), over the owner limit. An API rule
 * only: a stored log still folds.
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
  if (restored === undefined || ('removed' in restored.record && restored.record.removed)) {
    return false;
  }
  const { owner_type: type, owner_id: id } = now.data;
  return ownerPhotos(state, type, id) >= MAX_ATTACHMENTS_PER_OWNER;
}

function fileOf(e: ClientEvent): { id: string; sha256: string } | null {
  if (e.type !== 'attachment.added') return null;
  return { id: e.entity_id, sha256: e.payload.sha256 };
}

/**
 * Events whose file (ID and SHA-256) the ledger lacks (S5). Under the row lock, which the orphan
 * clean up also takes.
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

/** `removed_at` follows `state` (S6); a marked row keeps its time, so retention never grows. */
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
