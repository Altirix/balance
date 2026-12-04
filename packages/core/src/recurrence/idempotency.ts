import { EventId, ExpenseId } from '@balance/schema';
import { dayNumber, parseCalendarDate } from './calendar';
import { RecurrenceError } from './errors';
import { sha256 } from './sha256';

/**
 * Deterministic IDs for one run of a recurring bill (section 8.2, D06, I13).
 * A worker that runs twice for the same run makes the same IDs, so the push is idempotent by
 * event ID (D06) and the unique index on `(recurring_bill_id, occurrence_date)` holds (I13).
 *
 * The IDs are valid UUIDv7 strings (RFC 9562), so they pass the schema ID checks:
 * - `unix_ts_ms` (48 bits): midnight UTC of the run date. IDs of one bill sort by run date.
 * - version 7, variant `10`.
 * - `rand_a` (12 bits) and `rand_b` (62 bits): the first bits of SHA-256 over a versioned
 *   label, the ID kind, the group ID, the bill ID and the run date.
 * The group ID is part of the hash, so a bill ID copied into another group gives other IDs:
 * the event ID is a global primary key, and a copy must not block the first group's posts.
 */

/** Version label of the derivation. Change it only together with a data migration. */
const DERIVATION_LABEL = 'balance/recurrence/v1';

/** Kinds of ID derived for one run. */
export type OccurrenceIdKind = 'event' | 'expense';

const MS_PER_DAY = 86_400_000;

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function assertId(value: string, what: string): void {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\u0000')) {
    throw new RecurrenceError('RULE_INVALID', `${what} is empty or holds a NUL character`);
  }
}

/**
 * Idempotency key of one run: `billId:YYYY-MM-DD` (section 8.2). Equal keys mean the same run.
 * Throws `DATE_INVALID` for an invalid date.
 */
export function occurrenceKey(billId: string, occurrenceDate: string): string {
  assertId(billId, 'bill ID');
  parseCalendarDate(occurrenceDate, 'occurrence date');
  return `${billId}:${occurrenceDate}`;
}

/**
 * Deterministic UUIDv7 for one run. Same inputs give the same ID on every machine.
 * Different kinds, groups, bills or dates give different IDs (up to a 74-bit hash collision).
 */
export function occurrenceUuid(
  kind: OccurrenceIdKind,
  groupId: string,
  billId: string,
  occurrenceDate: string,
): string {
  assertId(groupId, 'group ID');
  assertId(billId, 'bill ID');
  const date = parseCalendarDate(occurrenceDate, 'occurrence date');
  const digest = sha256(
    [DERIVATION_LABEL, kind, groupId, billId, occurrenceDate].join('\u0000'),
  );
  const bytes = new Uint8Array(16);
  let ms = dayNumber(date) * MS_PER_DAY;
  for (let i = 5; i >= 0; i -= 1) {
    bytes[i] = ms % 256;
    ms = Math.floor(ms / 256);
  }
  bytes[6] = 0x70 | ((digest[0] as number) & 0x0f);
  bytes[7] = digest[1] as number;
  bytes[8] = 0x80 | ((digest[2] as number) & 0x3f);
  bytes.set(digest.subarray(3, 10), 9);
  const h = hex(bytes);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Event ID of the `expense.created` event for one run. */
export function occurrenceEventId(
  groupId: string,
  billId: string,
  occurrenceDate: string,
): EventId {
  return EventId.parse(occurrenceUuid('event', groupId, billId, occurrenceDate));
}

/** Expense ID (the event `entity_id`) of the expense for one run. */
export function occurrenceExpenseId(
  groupId: string,
  billId: string,
  occurrenceDate: string,
): ExpenseId {
  return ExpenseId.parse(occurrenceUuid('expense', groupId, billId, occurrenceDate));
}
