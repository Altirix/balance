import type { ProjectionState, Revision } from '@balance/core';
import type { StoredEvent } from '@balance/schema';
import type { BalanceDb } from '../db/schema';

/** Prefix of the `meta` key that holds the rate notice of one group. */
export const RATE_NOTICE_KEY_PREFIX = 'rate_notice:';

/** The rate notice of one group, kept in `meta`. */
interface RateNoticeRow {
  /** Highest seq already checked for rate confirmations. */
  cursor: number;
  /** Entries whose base amount a confirmed rate changed since the last OK. */
  changed: number;
}

function keyOf(groupId: string): string {
  return `${RATE_NOTICE_KEY_PREFIX}${groupId}`;
}

function readRow(value: unknown): RateNoticeRow | null {
  if (typeof value !== 'object' || value === null) return null;
  const { cursor, changed } = value as Record<string, unknown>;
  if (typeof cursor !== 'number' || typeof changed !== 'number') return null;
  return { cursor, changed };
}

function baseAmountOf(revision: Revision | undefined): number | null {
  const data = (revision?.record as { data?: { base_amount?: unknown } } | undefined)?.data;
  return typeof data?.base_amount === 'number' ? data.base_amount : null;
}

/** True when the confirmation `event` changed the base amount of its entity (balances moved). */
function changedBalances(state: ProjectionState, event: StoredEvent): boolean {
  const revisions = state.history[event.entity_id] ?? [];
  const i = revisions.findIndex((r) => r.record.lastEventId === event.id);
  if (i <= 0) return false;
  return baseAmountOf(revisions[i]) !== baseAmountOf(revisions[i - 1]);
}

/**
 * Counts stored rate confirmations after the notice cursor that changed balances (D13: "after
 * sync the server rate replaces the provisional rate"), from this or any other device. The first
 * call for a group only sets the cursor, so the history of a group never makes a notice.
 */
export async function noteRateChanges(
  db: BalanceDb,
  groupId: string,
  confirmed: ProjectionState,
): Promise<void> {
  const key = keyOf(groupId);
  const row = readRow((await db.meta.get(key))?.value);
  const head = confirmed.lastSeq;
  if (row === null) {
    await db.meta.put({ key, value: { cursor: head, changed: 0 } satisfies RateNoticeRow });
    return;
  }
  if (head <= row.cursor) return;
  const events = await db.events
    .where('[group_id+seq]')
    .between([groupId, row.cursor + 1], [groupId, head], true, true)
    .toArray();
  let changed = 0;
  for (const e of events) {
    if (e.type !== 'expense.rate_confirmed' && e.type !== 'settlement.rate_confirmed') continue;
    if (changedBalances(confirmed, e)) changed += 1;
  }
  await db.meta.put({
    key,
    value: { cursor: head, changed: row.changed + changed } satisfies RateNoticeRow,
  });
}

/** Entries whose balances a confirmed rate changed since the last OK. 0 for none. */
export async function loadRateNotice(db: BalanceDb, groupId: string): Promise<number> {
  return readRow((await db.meta.get(keyOf(groupId)))?.value)?.changed ?? 0;
}

/** "OK" on the rate notice. Keeps the cursor. */
export async function dismissRateNotice(db: BalanceDb, groupId: string): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    const row = readRow((await db.meta.get(keyOf(groupId)))?.value);
    if (row !== null) await db.meta.put({ key: keyOf(groupId), value: { ...row, changed: 0 } });
  });
}
