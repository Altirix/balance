import type { ItemSplitPreview } from '@balance/core';
import type { ItemsDraft } from './split-draft';

/*
 * What the Items tab of the split card shows (boards AddExpenseItemsNew, EditExpenseItems):
 * who had how many items, whether the receipt has tax, tip, a service charge or a discount, and
 * what the items still need to reach the amount.
 */

/** How many lines each member is on. */
export function itemCounts(items: ItemsDraft): Map<string, number> {
  const counts = new Map<string, number>();
  for (const line of items.lines) {
    for (const id of line.assignees) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

/** Lines that nobody has yet. */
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
