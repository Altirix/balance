import { buildOccurrenceExpense, occurrenceEventId, occurrenceExpenseId } from '@balance/core';
import { StoredEvent, SYSTEM_DEVICE_ID, type RecurringCreatedPayload } from '@balance/schema';
import { getDb } from '../src/db/schema';
import { createRecurring } from '../src/features/recurring';
import { loadState } from '../src/group/local';
import { seedBalancesGroup, type Seeded } from './balances-seed';

export type Flat = Seeded & { who: { groupId: string; memberId: string } };

/** Ana, Ben, Chloe in GBP, all joined 2025-09-01. This device is Ana. */
export async function seedFlat(): Promise<Flat> {
  const seeded = await seedBalancesGroup({ names: ['Ana', 'Ben', 'Chloe'] });
  return { ...seeded, who: { groupId: seeded.groupId, memberId: seeded.ids.Ana as string } };
}

/** A monthly rent bill paid by Ana, split equally between the three. */
export function rentPayload(g: Flat, over: Partial<RecurringCreatedPayload> = {}) {
  return {
    title: 'Rent',
    amount: 90000,
    currency: 'GBP',
    payer_member_id: g.ids.Ana as string,
    preset_id: null,
    split: {
      method: 'equal',
      inputs: {
        participants: ['Ana', 'Ben', 'Chloe'].map((n) => ({ member_id: g.ids[n] as string })),
      },
    },
    category_id: '00000000-0000-7000-8000-000000000005',
    frequency: 'monthly',
    anchor_date: '2026-10-01',
    day_of_month: null,
    end_date: null,
    pro_rata: false,
    ...over,
  } as RecurringCreatedPayload;
}

/** Saves a bill through the outbox path and returns its ID. */
export async function saveBill(g: Flat, over: Partial<RecurringCreatedPayload> = {}) {
  return createRecurring(g.who, rentPayload(g, over));
}

/** Stores the expense the worker would post for one run, as a confirmed system event. */
export async function postRun(g: Flat, billId: string, date: string): Promise<void> {
  const state = await loadState(g.groupId);
  const bill = state.recurring[billId];
  if (bill === undefined) throw new Error('no bill');
  const { payload } = buildOccurrenceExpense({
    billId,
    bill: bill.data,
    occurrenceDate: date,
    baseCurrency: 'GBP',
    roster: { activeMemberIds: Object.keys(state.members) },
  });
  const db = getDb();
  const seq = (await db.events.count()) + 1;
  await db.events.put(
    StoredEvent.parse({
      id: occurrenceEventId(g.groupId, billId, date),
      group_id: g.groupId,
      type: 'expense.created',
      entity_type: 'expense',
      entity_id: occurrenceExpenseId(g.groupId, billId, date),
      base_version: 0,
      author_kind: 'system',
      author_member_id: null,
      device_id: SYSTEM_DEVICE_ID,
      batch_id: null,
      client_ts: `${date}T00:00:00.000Z`,
      schema_version: 1,
      payload,
      seq,
      entity_version: 1,
      conflict: false,
      server_ts: `${date}T00:00:00.000Z`,
    }),
  );
}
