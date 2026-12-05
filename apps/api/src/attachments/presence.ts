import { and, eq, inArray } from 'drizzle-orm';
import type { ClientEvent } from '@balance/schema';
import { tokenHashesEqual } from '../auth/token';
import type { Transaction } from '../db/client';
import { attachmentObjects } from '../db/schema/index';

/** Fixed reason of a push result for an `attachment.added` whose file is not stored (S5). */
export const ATTACHMENT_MISSING_REASON =
  'The server does not hold this file. Upload it again, then send the event again.';

/** The file facts of an `attachment.added`, or null for any other event. */
function fileOf(e: ClientEvent): { id: string; sha256: string } | null {
  if (e.type !== 'attachment.added') return null;
  return { id: e.entity_id, sha256: e.payload.sha256 };
}

/**
 * IDs of the `attachment.added` events in `clientEvents` whose file the group does not hold: no
 * ledger row of the group has the attachment ID (the entity ID of the event) with the same
 * SHA-256 (security review M3-14, S5). Run it inside the append transaction, after the group row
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
