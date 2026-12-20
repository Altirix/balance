import { Blob as NodeBlob } from 'node:buffer';
import { ClientEvent, newId } from '@balance/schema';
import type { PreparedImage } from '../src/features/attachments/image';
import { addExpense } from '../src/features/expenses/data';
import { changeOf, eventOf } from '../src/group/events';
import { buildExpensePayload, newExpenseDraft } from '../src/features/expenses/form';
import { buildAttachmentAdded } from '../src/features/attachments/photos';
import { getDb } from '../src/db/store';
import { toStoredEvent } from '../src/group/local';
import { outboxEvents, seedWithDan } from './expenses-support';

// fake-indexeddb cannot store the Blob of jsdom (it comes back as an empty object), but it keeps a
// Node Blob whole. Tests of the photo files therefore use the Node class. Real browsers keep both.
globalThis.Blob = NodeBlob as unknown as typeof Blob;

export type World = Awaited<ReturnType<typeof seedWithDan>>;

/** Bytes of a fake photo. The real pipeline needs a browser; tests inject this instead. */
export async function fakePrepared(
  label = 'photo',
  width = 800,
  height = 600,
): Promise<PreparedImage> {
  const bytes = new TextEncoder().encode(`RIFF....WEBP ${label} ${newId()}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const sha256 = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join(
    '',
  );
  return {
    blob: new Blob([bytes], { type: 'image/webp' }),
    width,
    height,
    bytes: bytes.length,
    mime: 'image/webp',
    sha256,
  };
}

function payloadFor(g: World, title: string) {
  const ids = [g.ana, g.ben, g.chloe];
  const draft = {
    ...newExpenseDraft({ date: '2025-11-01', payerId: g.ben, participantIds: ids }),
    title,
    amount: '48.00',
  };
  return buildExpensePayload(draft, { currency: 'GBP', groupMemberIds: [...ids, g.dan] });
}

/** An expense that is only in the outbox (made on this device, not pushed). Returns its ID. */
export async function pendingExpense(g: World, title = 'Groceries'): Promise<string> {
  const event = await addExpense({ groupId: g.groupId, memberId: g.ana }, payloadFor(g, title));
  return event.entity_id;
}

/** An expense that is in the confirmed log, with an optional photo that another device added. */
export async function storedExpenseWithPhoto(
  g: World,
  photo: PreparedImage | null,
  title = 'Groceries',
): Promise<{ expenseId: string; attachmentId: string }> {
  const created = eventOf(
    { groupId: g.groupId, deviceId: 'device-of-ben', authorMemberId: g.ben },
    changeOf('expense', 'created', { id: newId(), version: 0 }, payloadFor(g, title)),
  );
  const rows = [toStoredEvent(created, g.lastSeq + 1)];
  const attachmentId = newId();
  if (photo !== null) {
    const added: ClientEvent = buildAttachmentAdded(
      { groupId: g.groupId, deviceId: 'device-of-ben', authorMemberId: g.ben },
      attachmentId,
      newId(),
      {
        owner_type: 'expense',
        owner_id: created.entity_id as never,
        mime: photo.mime,
        bytes: photo.bytes,
        width: photo.width,
        height: photo.height,
        sha256: photo.sha256 as never,
      },
    );
    rows.push(toStoredEvent(added, g.lastSeq + 2));
  }
  await getDb().events.bulkPut(rows);
  await getDb().groups.update(g.groupId, { cursor_seq: g.lastSeq + rows.length });
  return { expenseId: created.entity_id, attachmentId };
}

/** Types of the outbox events, in order. */
export async function outboxTypes(): Promise<string[]> {
  return (await outboxEvents()).map((e) => e.type);
}
