import { categoryVisual, type CategoryVisual } from '../categories/visual';
import {
  categoryParentId,
  isOpenReceipt,
  refundStatus,
  resolveCategory,
  type ExpenseRecord,
  type ProjectionState,
} from '@balance/core';
import { t } from '../../i18n';
import { memberName } from './members';
import type { ExpenseCreatedPayload, Item } from '@balance/schema';

export interface ExpenseRow {
  id: string;
  title: string;
  date: string;
  /** Signed minor units in the expense currency. Negative is a refund. */
  amount: number;
  currency: string;
  /** Signed minor units in the group currency. Equal to `amount` for the group currency. */
  baseAmount: number;
  /** The group currency. */
  baseCurrency: string;
  /** True while the rate is a provisional rate from an offline device (D13). */
  provisional: boolean;
  refund: boolean;
  /** Names of the payers, the one who paid most first. */
  payerNames: string[];
  /** IDs of the payers, in the same order as `payerNames`. */
  payerIds: string[];
  /** The stored category ID. */
  categoryId: string;
  /** Stored ID of the parent when the category is a sub-category (D37), else null. */
  categoryParentId: string | null;
  /** The share of the given member, or null when that member is not in the split. */
  yourShare: number | null;
  /** Icon and name of the category. */
  category: CategoryDisplay;
  /** The category tile: tone and line icon (gap 53). */
  tile: CategoryVisual;
  /** True while the last change waits in the outbox. */
  pending: boolean;
  /** The recurring bill that made this expense, or null for a manual expense. */
  recurringBillId: string | null;
  /** A run of a varying bill that counts its estimate until the real bill is put in (16 Dec). */
  estimate: boolean;
  /** True for an item split with a line that has no member: it counts 0 until all are assigned. */
  openReceipt: boolean;
  /** Linked refunds of this expense (D39): `full`, `partial`, or null when there is none. */
  refunded: 'full' | 'partial' | null;
  /** Receipt lines of an item split (gap 65): all, those you are on, those nobody is on. */
  items: { total: number; mine: number; unassigned: number } | null;
}

/** Lines of an item split: a line you share counts as yours (gap 65). Null for other splits. */
function itemCounts(split: ExpenseRecord['data']['split'], memberId: string): ExpenseRow['items'] {
  if (split.method !== 'item') return null;
  const lines = split.inputs.items;
  return {
    total: lines.length,
    mine: lines.filter((l) => l.assignees.some((a) => a.member_id === memberId)).length,
    unassigned: lines.filter((l) => l.assignees.length === 0).length,
  };
}

/** Payer lines, the largest amount first. Same amount: the order of the saved lines. */
function payersByAmount(payers: ExpenseRecord['data']['payers']): ExpenseRecord['data']['payers'] {
  return payers
    .map((p, index) => ({ p, index }))
    .sort((a, b) => Math.abs(b.p.amount) - Math.abs(a.p.amount) || a.index - b.index)
    .map(({ p }) => p);
}

/** Payer names, the largest amount first. Same amount: the order of the saved lines. */
export function payerNamesOf(
  state: ProjectionState,
  payers: ExpenseRecord['data']['payers'],
): string[] {
  return payersByAmount(payers).map((p) => memberName(state, p.member_id));
}

/** Everyone whose balance the expense moves, its payers and its shares, in group order. */
export function touchedNames(state: ProjectionState, record: ExpenseRecord): string[] {
  const ids = new Set<string>(
    [...record.data.payers, ...record.data.shares]
      .filter((l) => l.amount !== 0)
      .map((l) => l.member_id),
  );
  return Object.keys(state.members)
    .filter((id) => ids.has(id))
    .concat([...ids].filter((id) => !(id in state.members)))
    .map((id) => memberName(state, id));
}

function toRow(state: ProjectionState, record: ExpenseRecord, memberId: string): ExpenseRow {
  const { data } = record;
  const mine = data.shares.find((s) => s.member_id === memberId);
  const baseCurrency = state.group?.data.base_currency ?? data.currency;
  const payers = payersByAmount(data.payers);
  return {
    id: record.id,
    title: data.title,
    date: data.expense_date,
    amount: data.amount,
    currency: data.currency,
    baseAmount: data.base_amount,
    baseCurrency,
    provisional: data.currency !== baseCurrency && data.rate_source === 'provisional',
    refund: data.amount < 0,
    payerNames: payers.map((p) => memberName(state, p.member_id)),
    payerIds: payers.map((p) => p.member_id),
    categoryId: data.category_id,
    categoryParentId: categoryParentId(state, data.category_id),
    category: categoryDisplay(state, data.category_id),
    tile: categoryVisual(state, data.category_id),
    yourShare: mine === undefined || mine.amount === 0 ? null : mine.amount,
    pending: record.lastSeq === null,
    recurringBillId: data.recurring_bill_id,
    estimate: data.estimate === true,
    openReceipt: isOpenReceipt(data.split),
    refunded: refundedKind(state, record.id),
    items: itemCounts(data.split, memberId),
  };
}

/** `full` or `partial` when linked refunds gave money back for the expense, else null. */
function refundedKind(state: ProjectionState, id: string): 'full' | 'partial' | null {
  const kind = refundStatus(state, id)?.kind;
  return kind === 'full' || kind === 'partial' ? kind : null;
}

/** Newest date first. Same date: the later entry (the larger ID) first. */
export function newestFirst(a: ExpenseRecord, b: ExpenseRecord): number {
  const sameDay = a.data.expense_date === b.data.expense_date;
  const bFirst = sameDay ? a.id < b.id : a.data.expense_date < b.data.expense_date;
  return bFirst ? 1 : -1;
}

/** Expenses that are not deleted, newest date first. Same date: the later entry first. */
export function listExpenseRows(state: ProjectionState, memberId: string): ExpenseRow[] {
  return Object.values(state.expenses)
    .filter((e) => !e.deleted)
    .sort(newestFirst)
    .map((e) => toRow(state, e, memberId));
}

/** Icon and name of a stored category ID. Unknown IDs show as "Other". */
export interface CategoryDisplay {
  icon: string;
  /** The name; for a sub-category, its parent and its name ("Utilities › Water", D37). */
  label: string;
  /** Name of the top-level category: the parent of a sub-category, else the category itself. */
  topLabel: string;
  /** Name of the sub-category, or '' for a top-level category. */
  subLabel: string;
}

/**
 * Icon and name for a stored category ID: a default category, a custom one, or "Other". Core
 * `resolveCategory`, the same rule as the summary and the budgets. The icon is the category's own.
 */
export function categoryDisplay(
  state: Pick<ProjectionState, 'categories'>,
  id: string,
): CategoryDisplay {
  const info = resolveCategory(state, id);
  if (info.parent === null) {
    return { icon: info.icon, label: info.name, topLabel: info.name, subLabel: '' };
  }
  return {
    icon: info.icon,
    label: t.categories.path(info.parent.name, info.name),
    topLabel: info.parent.name,
    subLabel: info.name,
  };
}

/** The receipt list saved on an expense that is not split by items (shown on its detail). */
export interface SavedItemList {
  /** The lines, in receipt order. */
  lines: Item[];
  /** Discount, tax, service, and tip rows that are above 0. */
  charges: Item[];
}

/**
 * The saved list of an expense split another way than by items (a scanned receipt split
 * equally), or null: an item split shows its lines through the split, and most expenses have
 * no list.
 */
export function savedItemList(data: ExpenseCreatedPayload): SavedItemList | null {
  if (data.split.method === 'item' || data.items.length === 0) return null;
  return {
    lines: data.items.filter((i) => i.kind === 'item'),
    charges: data.items.filter((i) => i.kind !== 'item'),
  };
}

/** A payment between two members, as a row of the Expenses list (mirrored row, 16 Dec pick B). */
export interface PaymentRow {
  id: string;
  date: string;
  fromId: string;
  toId: string;
  fromName: string;
  toName: string;
  /** Minor units in the payment currency, above 0. */
  amount: number;
  currency: string;
  /** Minor units in the group currency. */
  baseAmount: number;
  baseCurrency: string;
  /** True while the rate is a provisional rate from an offline device (D13). */
  provisional: boolean;
  /** The given member's side of the payment, or null when it is between two others. */
  yourSide: 'paid' | 'got' | null;
  /** True while the last change waits in the outbox. */
  pending: boolean;
}

/** Payments that are not deleted, newest date first. Same date: the later entry first. */
export function listPaymentRows(state: ProjectionState, memberId: string): PaymentRow[] {
  const baseCurrency = state.group?.data.base_currency ?? 'GBP';
  return Object.values(state.settlements)
    .filter((s) => !s.deleted)
    .sort(
      (a, b) => b.data.settled_date.localeCompare(a.data.settled_date) || b.id.localeCompare(a.id),
    )
    .map(({ id, data, lastSeq }) => ({
      id,
      date: data.settled_date,
      fromId: data.from_member_id,
      toId: data.to_member_id,
      fromName: memberName(state, data.from_member_id),
      toName: memberName(state, data.to_member_id),
      amount: data.amount,
      currency: data.currency,
      baseAmount: data.base_amount,
      baseCurrency,
      provisional: data.currency !== baseCurrency && data.rate_source === 'provisional',
      yourSide:
        data.from_member_id === memberId ? 'paid' : data.to_member_id === memberId ? 'got' : null,
      pending: lastSeq === null,
    }));
}
