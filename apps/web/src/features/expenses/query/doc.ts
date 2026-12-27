import { currencyExponent, foldText, itemHasText, type ProjectionState } from '@balance/core';
import { t } from '../../../i18n';
import { allCategoryOptions } from '../../categories';
import { memberName } from '../data';
import type { ExpenseRow, PaymentRow } from '../list';
import {
  filterMatches,
  type QueryCategory,
  type QueryContext,
  type QueryDoc,
  type QueryMember,
} from './keys';
import type { ParsedQuery, QueryNode } from './parse';
import { handleOf } from './values';

/**
 * The search data of the expense list: one doc per row, the test of a row against a query, and
 * the names of the group's members and categories as the search writes them.
 */

function exponentOf(code: string): number {
  try {
    return currencyExponent(code);
  } catch {
    return 2;
  }
}

/**
 * The split tab a stored method belongs to (D50: Equal, Shares, Exact). Shares covers weights and
 * percents. An item split names an amount for each person, as Exact does.
 */
const SPLIT_TAB: Readonly<Record<string, string>> = {
  equal: 'equal',
  weight: 'shares',
  percent: 'shares',
  exact: 'exact',
  item: 'exact',
};

/** Expenses with a kept picture (a scanned receipt). */
function picturedExpenses(state: ProjectionState): ReadonlySet<string> {
  const out = new Set<string>();
  for (const a of Object.values(state.attachments)) {
    if (!a.removed && a.data.owner_type === 'expense') out.add(a.data.owner_id);
  }
  return out;
}

/** The members of each side of an expense, from its payer and share lines. */
function peopleOf(
  row: ExpenseRow,
  data: ProjectionState['expenses'][string]['data'] | undefined,
): QueryDoc['people'] {
  const amounts = (lines: readonly { member_id: string; amount: number }[] = []) =>
    new Map<string, number>(lines.map((l) => [l.member_id, l.amount]));
  const paid = amounts(data?.payers);
  const share = amounts(data?.shares);
  const everyone = [...new Set([...paid.keys(), ...share.keys()])];
  // Signed amounts, so a refund (all negative) turns owing and owed around.
  const gap = (id: string) => (share.get(id) ?? 0) - (paid.get(id) ?? 0);
  const nonZero = (lines: ReadonlyMap<string, number>) =>
    new Set([...lines].filter(([, amount]) => amount !== 0).map(([id]) => id));
  const payers = data === undefined ? new Set(row.payerIds) : nonZero(paid);
  const sharers = nonZero(share);
  return {
    paid: payers,
    with: sharers,
    involved: new Set([...payers, ...sharers]),
    owes: new Set(everyone.filter((id) => gap(id) > 0)),
    owed: new Set(everyone.filter((id) => gap(id) < 0)),
    by: new Set<string>(),
  };
}

/**
 * Search data of one row: the words the row shows (name, category with its parent, payers,
 * currency, marks), the note, the receipt lines and the members in the split, the totals, and
 * what the filters read. A deleted or missing record gives what the row alone holds.
 */
export function queryDocOf(
  state: ProjectionState,
  row: ExpenseRow,
  pictured: ReadonlySet<string> = picturedExpenses(state),
): QueryDoc {
  const data = state.expenses[row.id]?.data;
  const people = peopleOf(row, data);
  const marks: [boolean, string][] = [
    [row.refund, t.common.refund],
    [row.recurringBillId !== null, t.recurring.mark],
    [row.openReceipt, t.receipt.openBadge],
    [row.refunded === 'full', t.common.refunded],
    [row.refunded === 'partial', t.refunds.tagPartial],
  ];
  const lines = data === undefined ? [] : [...data.payers, ...data.shares];
  const lineNames = lines.filter((l) => l.amount !== 0).map((l) => memberName(state, l.member_id));
  const names = new Set([...row.payerNames, ...lineNames]);
  const items = (data?.items ?? []).flatMap((i) => [
    i.label,
    ...(i.printed_name === undefined ? [] : [i.printed_name]),
  ]);
  const words = [row.title, row.category.label, row.currency];
  words.push(...marks.filter(([on]) => on).map(([, mark]) => mark));
  words.push(...(data?.note == null ? [] : [data.note]), ...items, ...names);

  const totals = [{ minor: Math.abs(row.amount), exponent: exponentOf(row.currency) }];
  if (row.currency !== row.baseCurrency) {
    totals.push({ minor: Math.abs(row.baseAmount), exponent: exponentOf(row.baseCurrency) });
  }
  const flags = Object.entries({
    expense: true,
    receipt: pictured.has(row.id),
    note: (data?.note ?? '').trim() !== '',
    recurring: row.recurringBillId !== null,
    pending: row.pending,
    refund: row.refund,
  }).flatMap(([flag, on]) => (on ? [flag] : []));
  const split = SPLIT_TAB[data?.split.method ?? ''];
  return {
    text: foldText(words.join('\n')),
    date: row.date,
    totals,
    categoryId: row.categoryId,
    people,
    flags: new Set(split === undefined ? flags : [...flags, split]),
    items,
    currency: row.currency,
  };
}

/**
 * Search data of a payment row (`is:payment`): the words the row shows (both names, the currency
 * and "Payment"), the date, the amounts, and the payer and the payee. `paid:` names who paid it,
 * `with:` who got it, `@` either of them. It has no category, split, note or receipt lines.
 */
export function paymentDocOf(row: PaymentRow): QueryDoc {
  const totals = [{ minor: row.amount, exponent: exponentOf(row.currency) }];
  if (row.currency !== row.baseCurrency) {
    totals.push({ minor: Math.abs(row.baseAmount), exponent: exponentOf(row.baseCurrency) });
  }
  const none = new Set<string>();
  return {
    text: foldText([t.common.payment, row.fromName, row.toName, row.currency].join('\n')),
    date: row.date,
    totals,
    categoryId: '',
    people: {
      paid: new Set([row.fromId]),
      with: new Set([row.toId]),
      involved: new Set([row.fromId, row.toId]),
      owes: none,
      owed: none,
      by: none,
    },
    flags: new Set(row.pending ? ['payment', 'pending'] : ['payment']),
    items: [],
    currency: row.currency,
  };
}

/**
 * True when the query asks for `is:<word>` (not under a minus): Expenses lists payments only
 * then, and Activity lists an import's items one by one only then.
 */
export function asksFor(parsed: ParsedQuery, word: string): boolean {
  const asks = (node: QueryNode): boolean => {
    switch (node.kind) {
      case 'filter':
        return node.filter.key === 'is' && node.filter.word === word;
      case 'not':
      case 'text':
        return false;
      default:
        return node.children.some(asks);
    }
  };
  return parsed.terms.some(asks);
}

/** The words of a query that a receipt line can have met: plain words and `item:`, not excluded. */
export function itemWordsOf(parsed: ParsedQuery): string[] {
  const wordsOf = (node: QueryNode): string[] => {
    switch (node.kind) {
      case 'text':
        return [node.text];
      case 'filter':
        return node.filter.key === 'item' ? [node.filter.word] : [];
      case 'not':
        return [];
      default:
        return node.children.flatMap(wordsOf);
    }
  };
  return parsed.terms.flatMap(wordsOf);
}

/** Search data for every row, by expense ID. */
export function queryDocs(
  state: ProjectionState,
  rows: readonly ExpenseRow[],
): Map<string, QueryDoc> {
  const pictured = picturedExpenses(state);
  return new Map(rows.map((r) => [r.id, queryDocOf(state, r, pictured)]));
}

/** True when the expense meets the node. */
function nodeMatches(doc: QueryDoc, node: QueryNode): boolean {
  switch (node.kind) {
    case 'text':
      return (
        doc.text.includes(node.text) ||
        (!node.exact && doc.items.some((item) => itemHasText(item, node.text)))
      );
    case 'filter':
      return filterMatches(doc, node.filter);
    case 'not':
      return !nodeMatches(doc, node.child);
    case 'or':
      return node.children.some((child) => nodeMatches(doc, child));
    default:
      return node.children.every((child) => nodeMatches(doc, child));
  }
}

/** A test for one row: true when its search data meets every term. No terms passes every row. */
export function queryMatcher(
  docs: ReadonlyMap<string, QueryDoc>,
  parsed: ParsedQuery,
): (row: { id: string }) => boolean {
  if (parsed.terms.length === 0) return () => true;
  return (row) => {
    const doc = docs.get(row.id);
    return doc !== undefined && parsed.terms.every((term) => nodeMatches(doc, term));
  };
}

/**
 * Handles of the members: the first name (`ines`), or the first name and the first letter of the
 * next name when two share a first name (`ines.s`), or the whole name when that still clashes.
 * Archived members keep a handle, so old expenses stay searchable.
 */
export function memberHandles(members: readonly { id: string; name: string }[]): QueryMember[] {
  const words = members.map((m) =>
    handleOf(m.name)
      .split('-')
      .filter((w) => w !== ''),
  );
  const count = (list: readonly string[], value: string) => list.filter((v) => v === value).length;
  const first = words.map((w) => w[0] ?? '');
  const second = words.map((w, i) => {
    const name = first[i] ?? '';
    const initial = w[1]?.[0];
    return count(first, name) === 1 || initial === undefined ? name : `${name}.${initial}`;
  });
  return members.map((m, i) => {
    const short = second[i] ?? '';
    const handle = count(second, short) === 1 && short !== '' ? short : handleOf(m.name);
    return { id: m.id, name: m.name, handle };
  });
}

/** Categories with handles: the label (`eating-out`), or `parent.label` when two share it. */
function categoryHandles(state: ProjectionState): QueryCategory[] {
  const options = allCategoryOptions(state);
  const labels = options.map((o) => handleOf(o.label));
  const labelOf = new Map(options.map((o) => [o.id, o.label]));
  return options.map((o, i) => {
    const own = labels[i] ?? '';
    const clash = labels.filter((l) => l === own).length > 1;
    const parent = o.parentId === null ? undefined : labelOf.get(o.parentId);
    const handle = clash && parent !== undefined ? `${handleOf(parent)}.${own}` : own;
    return { id: o.id, label: o.label, parentId: o.parentId, handle };
  });
}

/** What the search needs from the group: members, categories, today, who this device is. */
export function queryContextOf(state: ProjectionState, meId: string, today: string): QueryContext {
  const members = Object.values(state.members).map((m) => ({ id: m.id, name: m.data.name }));
  return {
    today,
    meId,
    members: memberHandles(members),
    categories: categoryHandles(state),
    currency: state.group?.data.base_currency ?? 'EUR',
  };
}
