import type { ItemSplitPreview } from '@balance/core';
import { formatAmount } from '../../components/money';
import { sharesText, totalShares } from '../../components/form/split-card-model';
import { t } from '../../i18n';
import type { ItemsDraft, SplitDraft, SplitEvaluation } from './split-draft';

/*
 * What the Items tab of the split card shows (boards AddExpenseItemsNew, EditExpenseItems):
 * who had how many items, whether the receipt has tax, tip, a service charge or a discount, and
 * what the items still need to reach the amount.
 */

export function itemCounts(items: ItemsDraft): Map<string, number> {
  const counts = new Map<string, number>();
  for (const line of items.lines) {
    for (const id of line.assignees) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

export function unassignedCount(items: ItemsDraft): number {
  return items.lines.filter((l) => l.assignees.length === 0).length;
}

/** True when the receipt has more than its lines: tax on top, a tip, a service charge, a discount. */
export function hasExtras(preview: ItemSplitPreview | null): boolean {
  if (preview === null) return false;
  const r = preview.receipt;
  return r.tax !== 0 || r.tip !== 0 || r.service !== 0 || r.discount !== 0;
}

/**
 * How the items stand against the amount: `left` while they add up to less, `over` past it, and
 * `even` when they match or no amount was typed (the items total becomes the amount).
 */
export type ItemsGap =
  { kind: 'even' } | { kind: 'left'; gap: number } | { kind: 'over'; gap: number };

export function itemsGap(total: number | null, receiptTotal: number | null): ItemsGap {
  if (total === null || receiptTotal === null) return { kind: 'even' };
  const gap = Math.abs(total) - receiptTotal;
  if (gap > 0) return { kind: 'left', gap };
  if (gap < 0) return { kind: 'over', gap: -gap };
  return { kind: 'even' };
}

export interface SplitFooter {
  text: string;
  /** Exact amounts that do not add up: Save waits (board AddExpenseExact). */
  blocked: boolean;
}

/** The line above Save. */
export function splitFooter(
  split: SplitDraft,
  evaluation: SplitEvaluation,
  total: number | null,
  currency: string,
  /** The amount field is empty: Save waits for it (board AddExpenseNoAmount). */
  amountEmpty = false,
): SplitFooter {
  const e = t.sheets.expense;
  if (split.method === 'item') return itemsFooter(split, evaluation, total, currency);
  // A new expense starts with nobody: Save waits until people are added with the chips.
  if (split.included.length === 0) return { text: e.noPeople, blocked: true };
  if (amountEmpty) {
    return { text: e.waysNoAmount(split.included.length), blocked: true };
  }
  const shares = evaluation.shares;
  const { balance } = evaluation;
  if (split.method === 'exact' && balance.unit === 'money' && total !== null) {
    const gap = formatAmount(balance.gap, currency);
    if (balance.kind === 'short') return { text: e.exactLeft(gap), blocked: true };
    if (balance.kind === 'over') return { text: e.exactOver(gap), blocked: true };
  }
  if (total === null || shares === null) return { text: e.noAmount, blocked: false };
  const amount = formatAmount(total, currency);
  if (split.method === 'weight') {
    const whole = totalShares(split);
    if (whole > 0) {
      const each = formatAmount(Math.round(total / whole), currency);
      return { text: e.byShares(amount, sharesText(whole), each), blocked: false };
    }
  }
  const parts = shares.map((s) => s.amount).filter((a) => a !== 0);
  const high = Math.max(...parts.map(Math.abs));
  const low = Math.min(...parts.map(Math.abs));
  if (split.method === 'equal' && parts.length > 1 && high - low === 1) {
    const sign = total < 0 ? -1 : 1;
    return {
      text: e.nearlyEven(
        amount,
        parts.length,
        formatAmount(sign * high, currency),
        formatAmount(sign * low, currency),
      ),
      blocked: false,
    };
  }
  return { text: footerSummary(total, shares, currency), blocked: false };
}

/**
 * The line above Save on the Items tab (boards AddExpenseItemsNew, ScanManual): with no items,
 * "€38.00 · add items to split it"; items that do not reach the amount, or go past it, hold Save.
 * With no amount typed the items total becomes the amount.
 */
function itemsFooter(
  split: SplitDraft,
  evaluation: SplitEvaluation,
  total: number | null,
  currency: string,
): SplitFooter {
  const c = t.sheets.items;
  if (split.items.lines.length === 0) {
    return {
      text: total === null ? c.footerEmptyNoAmount : c.footerEmpty(formatAmount(total, currency)),
      // Save stays as drawn and says what is missing when tapped (board AddExpenseItemsNew).
      blocked: false,
    };
  }
  const gap = itemsGap(total, evaluation.receiptTotal);
  if (gap.kind === 'left') return { text: c.left(formatAmount(gap.gap, currency)), blocked: true };
  if (gap.kind === 'over') return { text: c.over(formatAmount(gap.gap, currency)), blocked: true };
  // Items that wait for someone: the amount is there, the split is not yet (an open receipt).
  const free = unassignedCount(split.items);
  const amount = total ?? evaluation.receiptTotal;
  if (free > 0 && amount !== null) {
    return { text: c.footerFree(formatAmount(amount, currency), free), blocked: false };
  }
  return {
    text: footerSummary(total ?? evaluation.receiptTotal, evaluation.shares, currency),
    blocked: false,
  };
}

/** The line above Save: the total, how many people share it, and each share when all are equal. */
function footerSummary(
  total: number | null,
  shares: readonly { amount: number }[] | null,
  currency: string,
): string {
  const s = t.sheets.expense;
  if (total === null || shares === null) return s.noAmount;
  const parts = shares.filter((x) => x.amount !== 0);
  const amount = formatAmount(total, currency);
  if (parts.length === 0) return s.noAmount;
  const first = parts[0]?.amount ?? 0;
  return parts.every((x) => x.amount === first)
    ? s.even(amount, parts.length, formatAmount(first, currency))
    : s.uneven(amount, parts.length);
}
