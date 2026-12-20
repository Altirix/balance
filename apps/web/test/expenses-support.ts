import { getDb } from '../src/db/store';

/** Events in the outbox of the device, in local order. */
export async function outboxEvents() {
  const rows = await outboxRows();
  return rows.map((r) => r.event);
}

/** Outbox rows in local order. */
export async function outboxRows() {
  const rows = await getDb().outbox.toArray();
  return rows.sort((a, b) => a.local_order - b.local_order);
}
