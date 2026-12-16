import { ClientEvent } from '@balance/schema';
import { getDb, type BalanceDb } from '../../db/schema';
import { setPendingCount } from '../../state/sync-status';

const MAX_ORDER = Number.MAX_SAFE_INTEGER;

/**
 * Write one client event to the outbox (state `pending`) and update the sync pill count.
 * The event must pass the `@balance/schema` client event schema. The push to the server is a
 * later unit; this only writes to the device. Returns the stored event.
 */
export async function saveEvent(event: ClientEvent, db: BalanceDb = getDb()): Promise<ClientEvent> {
  const valid = ClientEvent.parse(event);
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
  setPendingCount(await db.outbox.count());
  return valid;
}
