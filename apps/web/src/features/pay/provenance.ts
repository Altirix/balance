import type { PaymentHandle } from '@balance/schema';
import type { OutboxRow } from '../../db/schema';
import { HANDLE_CHANGE_DAY_MS, HANDLE_CHANGE_RECENT_DAYS } from './constants';

/** The last event that changed the payment details of a member (security review T2). */
export interface HandleChange {
  /** Member who wrote the event. Null for a system author. */
  authorMemberId: string | null;
  /** When it was written (server time when the server confirmed it, else the device time). */
  at: string;
}

/** An event row as stored: confirmed rows from the log, or the event of an outbox row. */
interface LogEvent {
  type: string;
  entity_id: string;
  author_member_id: string | null;
  client_ts: string;
  server_ts?: string;
  payload: unknown;
}

/** Stable text of a handle list, so that the same set in another order is not a change. */
function handleKey(handles: readonly PaymentHandle[]): string {
  return JSON.stringify(
    handles.map((h) => [h.provider, h.value] as const).sort((a, b) => (a[0] < b[0] ? -1 : 1)),
  );
}

function handlesOf(event: LogEvent): readonly PaymentHandle[] | null {
  if (event.type !== 'member.added' && event.type !== 'member.updated') return null;
  const list = (event.payload as { payment_handles?: unknown } | null)?.payment_handles;
  return Array.isArray(list) ? (list as PaymentHandle[]) : null;
}

/**
 * Find the newest event of one member whose handle list differs from the list before it. Reads the
 * member's events newest first, so the list before an event is the next older one (empty before
 * the first). Events that do not carry a list are skipped. Returns null when the details never
 * changed (no handles ever saved).
 */
export function lastHandleChange(
  events: readonly LogEvent[],
  outbox: readonly OutboxRow[],
  memberId: string,
): HandleChange | null {
  const rows: LogEvent[] = events.filter((e) => e.entity_id === memberId);
  for (const row of outbox) {
    if (row.state === 'rejected' || row.state === 'confirmed') continue;
    if (row.event.entity_id === memberId) rows.push(row.event as unknown as LogEvent);
  }
  const lists = rows.flatMap((event) => {
    const list = handlesOf(event);
    return list === null ? [] : [{ event, key: handleKey(list) }];
  });
  for (let i = lists.length - 1; i >= 0; i -= 1) {
    const item = lists[i];
    if (item === undefined) continue;
    const before = i > 0 ? lists[i - 1]?.key : handleKey([]);
    if (item.key !== before) {
      return {
        authorMemberId: item.event.author_member_id,
        at: item.event.server_ts ?? item.event.client_ts,
      };
    }
  }
  return null;
}

/** True when a change must show the notice: another author, or newer than the limit. */
export function handleChangeNeedsNotice(
  change: HandleChange,
  payeeId: string,
  now: Date,
): boolean {
  if (change.authorMemberId !== payeeId) return true;
  const age = now.getTime() - Date.parse(change.at);
  return !(age >= HANDLE_CHANGE_RECENT_DAYS * HANDLE_CHANGE_DAY_MS);
}
