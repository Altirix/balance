import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  dueOccurrencesOn,
  RecurrenceError,
  type ProjectionState,
  type RecurringRecord,
} from '@balance/core';
import type { ClientEvent } from '@balance/schema';
import type { Transaction } from './client';
import { recurringBills, recurringOccurrences } from './schema/index';

/** A second expense for a recurring bill run (I13); the worker reads it as "already posted". */
export const OCCURRENCE_EXISTS_REASON =
  'An expense for this recurring bill and run date already exists (I13)';

export interface OccurrenceClaim {
  billId: string;
  occurrenceDate: string;
  expenseId: string;
  eventId: string;
}

export function claimKey(billId: string, occurrenceDate: string): string {
  return `${billId}:${occurrenceDate}`;
}

export function occurrenceClaim(e: ClientEvent): OccurrenceClaim | null {
  if (e.type !== 'expense.created') return null;
  const { recurring_bill_id: billId, occurrence_date: occurrenceDate } = e.payload;
  if (billId === null || occurrenceDate === null) return null;
  return { billId, occurrenceDate, expenseId: e.entity_id, eventId: e.id };
}

export async function takenOccurrences(
  tx: Transaction,
  groupId: string,
  claims: readonly OccurrenceClaim[],
): Promise<Set<string>> {
  const taken = new Set<string>();
  if (claims.length === 0) return taken;
  const rows = await tx
    .select({
      billId: recurringOccurrences.recurringBillId,
      date: recurringOccurrences.occurrenceDate,
    })
    .from(recurringOccurrences)
    .where(
      and(
        eq(recurringOccurrences.groupId, groupId),
        inArray(recurringOccurrences.recurringBillId, [...new Set(claims.map((c) => c.billId))]),
        inArray(recurringOccurrences.occurrenceDate, [
          ...new Set(claims.map((c) => c.occurrenceDate)),
        ]),
      ),
    );
  for (const r of rows) taken.add(claimKey(r.billId, r.date));
  return taken;
}

export async function recordOccurrences(
  tx: Transaction,
  groupId: string,
  claims: readonly OccurrenceClaim[],
): Promise<void> {
  if (claims.length === 0) return;
  await tx
    .insert(recurringOccurrences)
    .values(
      claims.map((c) => ({
        groupId,
        recurringBillId: c.billId,
        occurrenceDate: c.occurrenceDate,
        expenseId: c.expenseId,
        eventId: c.eventId,
      })),
    )
    .onConflictDoNothing();
}

/** An unreadable rule gives the anchor date, so the worker meets the bill and logs it. */
function firstUnpostedRun(record: RecurringRecord, lastPosted: string | null): string | null {
  try {
    // With limit 1 the first run is due on `today` or is the next due date, whatever `today` is.
    const r = dueOccurrencesOn({
      rule: record.data,
      status: { paused: false, resumeFrom: record.resumeFrom },
      lastPosted,
      today: record.data.anchor_date,
      limit: 1,
    });
    return r.due[0] ?? r.nextDue;
  } catch (err) {
    if (err instanceof RecurrenceError) return record.data.anchor_date;
    throw err;
  }
}

async function lastPostedDates(
  tx: Transaction,
  groupId: string,
  billIds: readonly string[],
): Promise<Map<string, string>> {
  if (billIds.length === 0) return new Map();
  const rows = await tx
    .select({
      billId: recurringOccurrences.recurringBillId,
      last: sql<string>`max(${recurringOccurrences.occurrenceDate})::text`,
    })
    .from(recurringOccurrences)
    .where(
      and(
        eq(recurringOccurrences.groupId, groupId),
        inArray(recurringOccurrences.recurringBillId, [...billIds]),
      ),
    )
    .groupBy(recurringOccurrences.recurringBillId);
  return new Map(rows.map((r) => [r.billId, r.last]));
}

/** Two statements whatever the bill count, so an import holds the group lock briefly. */
export async function syncRecurringBills(
  tx: Transaction,
  groupId: string,
  before: ProjectionState,
  after: ProjectionState,
): Promise<void> {
  const changed = Object.entries(after.recurring).filter(([id, r]) => before.recurring[id] !== r);
  if (changed.length === 0) return;
  const active = changed.filter(([, r]) => !r.deleted && !r.paused).map(([id]) => id);
  const lastPosted = await lastPostedDates(tx, groupId, active);
  const rows = changed.map(([id, record]) => ({
    groupId,
    id,
    nextDue:
      record.deleted || record.paused ? null : firstUnpostedRun(record, lastPosted.get(id) ?? null),
    paused: record.paused,
    deleted: record.deleted,
  }));
  await tx
    .insert(recurringBills)
    .values(rows)
    .onConflictDoUpdate({
      target: [recurringBills.groupId, recurringBills.id],
      set: {
        nextDue: sql`excluded.next_due`,
        paused: sql`excluded.paused`,
        deleted: sql`excluded.deleted`,
      },
    });
}

export async function lastPostedDate(tx: Transaction, groupId: string, billId: string) {
  return (await lastPostedDates(tx, groupId, [billId])).get(billId) ?? null;
}
