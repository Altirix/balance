import {
  computeBalances,
  formatAmount,
  ownEntry,
  simplifyDebts,
  type ProjectionState,
} from '@balance/core';
import type { EventType, PushKind, StoredEvent } from '@balance/schema';

/** What a notification says, and the screen it opens (`apps/web/public/push-sw.js`). */
export interface PushMessage {
  title: string;
  body: string;
  /** A path of the app. */
  open: string;
  group: string;
}

/** The events that can notify, and the choice each belongs to. */
export const NOTIFIED = {
  'expense.created': 'expenses',
  'settlement.created': 'payments',
} as const satisfies Partial<Record<EventType, PushKind>>;

interface Reader {
  memberId: string;
  kinds: readonly string[];
}

type Line = Pick<PushMessage, 'body' | 'open'>;

const nameOf = (state: ProjectionState, id: string | null) =>
  (id === null ? undefined : ownEntry(state.members, id)?.data.name) ?? 'Someone';

/** An expense that the reader shares or paid. */
function expenseLine(state: ProjectionState, event: StoredEvent, me: string): Line | null {
  const expense = ownEntry(state.expenses, event.entity_id);
  if (expense === undefined || expense.deleted) return null;
  const { title, amount, currency, shares, payers } = expense.data;
  const share = shares.find((s) => s.member_id === me);
  if (share === undefined && !payers.some((p) => p.member_id === me)) return null;
  const total = formatAmount(amount, currency);
  const added =
    event.author_kind === 'system'
      ? `${title} was added, ${total}.`
      : `${nameOf(state, event.author_member_id)} added ${title}, ${total}.`;
  const part = share === undefined ? '' : ` Your share is ${formatAmount(share.amount, currency)}.`;
  return { body: `${added}${part}`, open: `/expenses/${expense.id}` };
}

/** A payment to or from the reader. */
function paymentLine(state: ProjectionState, event: StoredEvent, me: string): Line | null {
  const payment = ownEntry(state.settlements, event.entity_id);
  if (payment === undefined || payment.deleted) return null;
  const { from_member_id: from, to_member_id: to, amount, currency } = payment.data;
  if (from !== me && to !== me) return null;
  const sum = formatAmount(amount, currency);
  const body =
    to === me ? `${nameOf(state, from)} paid you ${sum}.` : `You paid ${nameOf(state, to)} ${sum}.`;
  return { body, open: `/group?payment=${payment.id}` };
}

/** One message for everything new since the last one, or null when none of it is for the reader. */
export function newsFor(
  state: ProjectionState,
  events: readonly StoredEvent[],
  reader: Reader,
): PushMessage | null {
  const me = reader.memberId;
  const lines = events.flatMap((event) => {
    if (event.author_member_id === me) return [];
    if (event.type === 'expense.created' && reader.kinds.includes(NOTIFIED[event.type])) {
      return expenseLine(state, event, me) ?? [];
    }
    if (event.type === 'settlement.created' && reader.kinds.includes(NOTIFIED[event.type])) {
      return paymentLine(state, event, me) ?? [];
    }
    return [];
  });
  const [first] = lines;
  if (first === undefined) return null;
  const several = { body: `${lines.length} new expenses and payments.`, open: '/activity' };
  return { ...head(state), ...(lines.length === 1 ? first : several) };
}

/** "Ana asks for £16.00", or null when the reader no longer owes the one who asked. */
export function reminderFor(
  state: ProjectionState,
  reader: Reader,
  from: string,
): PushMessage | null {
  const debt = simplifyDebts(computeBalances(state)).find(
    (x) => x.from === reader.memberId && x.to === from,
  );
  if (debt === undefined) return null;
  const amount = formatAmount(debt.amount, state.group?.data.base_currency ?? '');
  return {
    ...head(state),
    body: `${nameOf(state, from)} asks you to pay ${amount}.`,
    open: `/group/member/${from}`,
  };
}

const head = (state: ProjectionState) => ({
  title: state.group?.data.name ?? 'Balance',
  group: state.group?.id ?? '',
});
