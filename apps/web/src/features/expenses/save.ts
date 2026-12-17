import { ClientEvent } from '@balance/schema';
import Dexie from 'dexie';
import { pushEvents } from '../../api/client';
import { getDb, type BalanceDb } from '../../db/schema';
import { setPendingCount, setStorageFull, syncInputs } from '../../state/sync-status';
import { isStorageFull, StorageFullError } from '../../sync/storage-full';

const MAX_ORDER = Number.MAX_SAFE_INTEGER;

/**
 * Write one client event to the outbox (state `pending`) and update the sync pill count.
 * The event must pass the `@balance/schema` client event schema. The push to the server is a
 * later unit; this only writes to the device. Returns the stored event.
 *
 * When the device storage is full, an online device sends the event straight to the server
 * instead, and an offline one throws `StorageFullError` (the pill then says "storage full").
 * Inside another transaction it throws `StorageFullError` at once: a network call there would
 * end that transaction.
 */
export async function saveEvent(event: ClientEvent, db: BalanceDb = getDb()): Promise<ClientEvent> {
  const valid = ClientEvent.parse(event);
  try {
    await db.transaction('rw', ['outbox'], async (tx) => {
      const last = await tx.outbox
        .where('[group_id+local_order]')
        .between([valid.group_id, 0], [valid.group_id, MAX_ORDER], true, true)
        .last();
      await tx.outbox.add({
        id: valid.id,
        group_id: valid.group_id,
        local_order: (last?.local_order ?? 0) + 1,
        state: 'pending',
        error: null,
        event: valid,
      });
    });
  } catch (error) {
    if (!isStorageFull(error)) throw error;
    setStorageFull(true);
    if (Dexie.currentTransaction !== null) throw new StorageFullError();
    await sendWithoutStoring(valid, db);
    return valid;
  }
  setStorageFull(false);
  setPendingCount(await db.outbox.count());
  return valid;
}

/** Sends one event to the server when the device has no room to queue it. */
async function sendWithoutStoring(event: ClientEvent, db: BalanceDb): Promise<void> {
  if (!syncInputs.get().online) throw new StorageFullError();
  const group = await db.groups.get(event.group_id);
  if (group === undefined) throw new StorageFullError();
  try {
    const outcome = await pushEvents(
      event.group_id,
      { token: group.token, grant: group.grant ?? null },
      [event],
    );
    if (outcome.kind !== 'accepted') throw new StorageFullError();
  } catch (error) {
    if (error instanceof StorageFullError) throw error;
    throw new StorageFullError();
  }
}
