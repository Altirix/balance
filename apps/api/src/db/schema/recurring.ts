import { sql } from 'drizzle-orm';
import { boolean, date, index, pgTable, primaryKey, uuid } from 'drizzle-orm/pg-core';
import { groupRef } from './groups';

/**
 * The worker fields of recurring bills (D18), written by the append path whenever a bill changes.
 * `next_due` is never later than the first run not posted yet, so the due query cannot miss one;
 * null when no run is left or the bill is paused or deleted.
 */
export const recurringBills = pgTable(
  'recurring_bills',
  {
    groupId: groupRef(),
    id: uuid('id').notNull(),
    nextDue: date('next_due', { mode: 'string' }),
    paused: boolean('paused').notNull(),
    deleted: boolean('deleted').notNull(),
  },
  (t) => [
    primaryKey({ name: 'recurring_bills_pkey', columns: [t.groupId, t.id] }),
    // Worker due query (data model section 2): due bills in date order, active ones only.
    index('recurring_bills_due_idx')
      .on(t.nextDue, t.groupId, t.id)
      .where(sql`not ${t.paused} and not ${t.deleted} and ${t.nextDue} is not null`),
  ],
);

export type RecurringBillRow = typeof recurringBills.$inferSelect;

/**
 * One row for each `expense.created` of a recurring bill run (I13): the unique key that refuses a
 * second expense for the same bill and date.
 */
export const recurringOccurrences = pgTable(
  'recurring_occurrences',
  {
    groupId: groupRef(),
    recurringBillId: uuid('recurring_bill_id').notNull(),
    occurrenceDate: date('occurrence_date', { mode: 'string' }).notNull(),
    expenseId: uuid('expense_id').notNull(),
    eventId: uuid('event_id').notNull(),
  },
  (t) => [
    primaryKey({
      name: 'recurring_occurrences_pkey',
      columns: [t.groupId, t.recurringBillId, t.occurrenceDate],
    }),
  ],
);

export type RecurringOccurrenceRow = typeof recurringOccurrences.$inferSelect;
