import {
  formatIban,
  paymentOptions,
  suggestHandle,
  type PaymentResult,
  type ProjectionState,
} from '@balance/core';
import { PaymentHandle } from '@balance/schema';
import { z } from 'zod/mini';
import { useLiveQuery } from '../../db/live';
import type { OutboxRow } from '../../db/store';
import { loadEvents, loadOutbox } from '../../group/local';

/** A saved detail of the payee and what it can do for this payment. */
export interface PayItem {
  handle: PaymentHandle;
  option: PaymentResult;
}

/**
 * The ways `from` can pay `to` (F11, F12, D22): what each saved detail of the payee can do, in
 * the payee's order with the suggested one first (core `suggestHandle`), and the payee's IBAN for
 * Copy all details.
 */
export function payWays(
  state: ProjectionState,
  from: string,
  to: string,
  payment: Parameters<typeof paymentOptions>[1],
): { items: PayItem[]; suggested: PaymentHandle | null; iban: string | undefined } {
  const handles = state.members[to]?.data.payment_handles ?? [];
  const items = paymentOptions(handles, payment).flatMap((option, i) => {
    const handle = handles[i];
    return handle === undefined ? [] : [{ option, handle }];
  });
  const usable = items.filter((x) => x.option.ok).map((x) => x.handle);
  const suggested = suggestHandle(state, usable, from, to);
  const iban = handles.find((h) => h.provider === 'iban' && h.label === undefined);
  return {
    items: [
      ...items.filter((x) => x.handle === suggested),
      ...items.filter((x) => x.handle !== suggested),
    ],
    suggested,
    iban: iban === undefined ? undefined : formatIban(iban.value),
  };
}

/** The last change of a member's payment details (security review T2). */
export interface HandleChange {
  /** Null for a system author. */
  authorMemberId: string | null;
  /** Server time once confirmed, else the device time. */
  at: string;
}

interface LogEvent {
  id: string;
  type: string;
  entity_id: string;
  author_member_id: string | null;
  client_ts: string;
  server_ts?: string;
  payload: unknown;
}

const HandlesPayload = z.object({ payment_handles: z.array(PaymentHandle) });
const RollbackPayload = z.object({ target_event_id: z.string() });

/** The same set of handles in another order is not a change. */
const handlesKey = (handles: readonly PaymentHandle[]) =>
  JSON.stringify(handles.map((h) => `${h.provider}:${h.value}`).sort());

/**
 * The newest event that changed a member's payment details, or null. A rollback sets the list
 * that was in place after its target, so rolling back to an old, hostile version counts as a
 * change (D52 fix A).
 */
export function lastHandleChange(
  events: readonly LogEvent[],
  outbox: readonly OutboxRow[],
  memberId: string,
): HandleChange | null {
  const pending = outbox
    .filter((row) => row.state !== 'rejected' && row.state !== 'confirmed')
    .map((row): LogEvent => row.event);
  const after = new Map<string, string>();
  let current = handlesKey([]);
  let last: LogEvent | null = null;
  for (const event of [...events, ...pending].filter((e) => e.entity_id === memberId)) {
    const before = current;
    const saved = HandlesPayload.safeParse(event.payload);
    const rolledBack = RollbackPayload.safeParse(event.payload);
    if ((event.type === 'member.added' || event.type === 'member.updated') && saved.success) {
      current = handlesKey(saved.data.payment_handles);
    } else if (event.type === 'entity.rolled_back' && rolledBack.success) {
      current = after.get(rolledBack.data.target_event_id) ?? current;
    }
    after.set(event.id, current);
    if (current !== before) last = event;
  }
  return last && { authorMemberId: last.author_member_id, at: last.server_ts ?? last.client_ts };
}

/** The last change of the payee's details, live: undefined while the log loads. */
export function useHandleChange(groupId: string, payeeId: string): HandleChange | null | undefined {
  return useLiveQuery(async () => {
    const [events, outbox] = await Promise.all([loadEvents(groupId), loadOutbox(groupId)]);
    return lastHandleChange(events, outbox, payeeId);
  }, [groupId, payeeId]);
}

/** A change newer than this gets the notice, also when the payee made it. */
const HANDLE_CHANGE_RECENT_MS = 30 * 86_400_000;

/** Pay asks to check the details: another author, or a recent change. */
export function handleChangeNeedsNotice(change: HandleChange, payeeId: string, now: Date): boolean {
  const age = now.getTime() - Date.parse(change.at);
  return change.authorMemberId !== payeeId || !(age >= HANDLE_CHANGE_RECENT_MS);
}
