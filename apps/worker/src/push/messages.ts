import {
  computeBalances,
  countedState,
  formatAmount,
  localDate,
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

interface Reader {
  memberId: string;
  kinds: readonly string[];
}

type Line = Pick<PushMessage, 'body' | 'open'>;

/** Letters of a comment that a notification quotes: a push service takes 4 KB at most. */
const QUOTE_LENGTH = 200;

const nameOf = (state: ProjectionState, id: string | null) =>
  (id === null ? undefined : ownEntry(state.members, id)?.data.name) ?? 'Someone';

/** An expense that the reader shares or paid, with their share. */
function expenseOf(state: ProjectionState, id: string, me: string) {
  const expense = ownEntry(state.expenses, id);
  if (expense === undefined || expense.deleted) return null;
  const share = expense.data.shares.find((s) => s.member_id === me);
  if (share === undefined && !expense.data.payers.some((p) => p.member_id === me)) return null;
  return { ...expense.data, share, open: `/expenses/${expense.id}` };
}

function expenseLine(state: ProjectionState, event: StoredEvent, me: string): Line | null {
  const expense = expenseOf(state, event.entity_id, me);
  if (expense === null) return null;
  const { title, amount, currency, share, open } = expense;
  const total = formatAmount(amount, currency);
  const added =
    event.author_kind === 'system'
      ? `${title} was added, ${total}.`
      : `${nameOf(state, event.author_member_id)} added ${title}, ${total}.`;
  const part = share === undefined ? '' : ` Your share is ${formatAmount(share.amount, currency)}.`;
  return { body: `${added}${part}`, open };
}

function commentLine(state: ProjectionState, event: StoredEvent, me: string): Line | null {
  const comment = ownEntry(state.comments, event.entity_id);
  if (comment === undefined || comment.removed) return null;
  const { expense_id: expenseId, member_id: writer, text } = comment.data;
  const expense = expenseOf(state, expenseId, me);
  if (expense === null) return null;
  const letters = Array.from(text);
  const quote =
    letters.length > QUOTE_LENGTH ? `${letters.slice(0, QUOTE_LENGTH).join('')}…` : text;
  return { body: `${nameOf(state, writer)} on ${expense.title}: ${quote}`, open: expense.open };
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

interface News {
  kind: PushKind;
  line: (state: ProjectionState, event: StoredEvent, me: string) => Line | null;
}

/** The events that can notify: the choice each belongs to, and what it says. */
const NEWS: Partial<Record<EventType, News>> = {
  'expense.created': { kind: 'expenses', line: expenseLine },
  'comment.added': { kind: 'expenses', line: commentLine },
  'settlement.created': { kind: 'payments', line: paymentLine },
};
export const NOTIFIED = Object.keys(NEWS);

/** One message for everything new since the last one, or null when none of it is for the reader. */
export function newsFor(
  state: ProjectionState,
  events: readonly StoredEvent[],
  reader: Reader,
): PushMessage | null {
  const me = reader.memberId;
  const lines = events.flatMap((event) => {
    if (event.author_member_id === me) return [];
    const news = NEWS[event.type];
    if (news === undefined || !reader.kinds.includes(news.kind)) return [];
    return news.line(state, event, me) ?? [];
  });
  const [first] = lines;
  if (first === undefined) return null;
  const several = { body: `${lines.length} new updates.`, open: '/activity' };
  return { ...head(state), ...(lines.length === 1 ? first : several) };
}

/** "Ana asks for £16.00", or null when the reader owes the one who asked nothing today. */
export function reminderFor(
  state: ProjectionState,
  reader: Reader,
  from: string,
): PushMessage | null {
  const group = state.group?.data;
  if (group === undefined) return null;
  const counted = countedState(state, localDate(group.time_zone, Date.now()));
  const debt = simplifyDebts(computeBalances(counted)).find(
    (x) => x.from === reader.memberId && x.to === from,
  );
  if (debt === undefined) return null;
  const amount = formatAmount(debt.amount, group.base_currency);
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
