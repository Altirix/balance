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
  id: string;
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
 * The handle list of a member after each of its events, oldest first. An event that carries a list
 * sets it. A rollback (`entity.rolled_back`) sets the list that was in place after its target
 * event, so rolling back to an old, hostile version counts as a change (D52 fix A). Events that
 * carry no list keep the list before them.
 */
function handleTimeline(rows: readonly LogEvent[]): { event: LogEvent; key: string }[] {
  const after = new Map<string, string>();
  let current = handleKey([]);
  return rows.map((event) => {
    const list = handlesOf(event);
    if (list !== null) current = handleKey(list);
    else if (event.type === 'entity.rolled_back') {
      const target = (event.payload as { target_event_id?: unknown } | null)?.target_event_id;
      current = (typeof target === 'string' ? after.get(target) : undefined) ?? current;
    }
    after.set(event.id, current);
    return { event, key: current };
  });
}

/**
 * Find the newest event of one member that changed its handle list: a save or a rollback. Returns
 * null when the details never changed (no handles ever saved).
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
  const timeline = handleTimeline(rows);
  for (let i = timeline.length - 1; i >= 0; i -= 1) {
    const item = timeline[i];
    if (item === undefined) continue;
    const before = i > 0 ? timeline[i - 1]?.key : handleKey([]);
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
export function handleChangeNeedsNotice(change: HandleChange, payeeId: string, now: Date): boolean {
  if (change.authorMemberId !== payeeId) return true;
  const age = now.getTime() - Date.parse(change.at);
  return !(age >= HANDLE_CHANGE_RECENT_DAYS * HANDLE_CHANGE_DAY_MS);
}
