import { sql } from 'drizzle-orm';
import { boolean, date, index, pgTable, primaryKey, uuid } from 'drizzle-orm/pg-core';
import { groups } from './groups';

/**
 * Server projection of recurring bills for the worker due query (data model section 2, D18).
 * Only the worker fields: the bill itself lives in the log and in the folded state. The append
 * path writes `paused`, `deleted` and a first `next_due` whenever a bill record changes (create,
 * update, pause, resume, delete, rollback). The worker moves `next_due` after each post.
 * `next_due` is never later than the first run that is not posted yet, so the due query cannot
 * miss a run. Null means no run is left (the schedule ended) or the bill is paused or deleted.
 * The key holds the group ID: entity IDs are made by clients and are unique only in a group.
 */
export const recurringBills = pgTable(
  'recurring_bills',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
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

/** Row read from `recurring_bills`. */
export type RecurringBillRow = typeof recurringBills.$inferSelect;

/**
 * One row for each stored `expense.created` that names a recurring bill and a run date (I13).
 * The server keeps no expense table, so this narrow table carries the unique key of
 * `expenses (recurring_bill_id, occurrence_date)`. The append path writes it in the same
 * transaction as the event, and refuses a second expense for the same bill and date. The
 * latest date of a bill is its last posted run.
 */
export const recurringOccurrences = pgTable(
  'recurring_occurrences',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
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

/** Row read from `recurring_occurrences`. */
export type RecurringOccurrenceRow = typeof recurringOccurrences.$inferSelect;
