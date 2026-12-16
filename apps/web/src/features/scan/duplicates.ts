import { findRepeatedRuns, type RepeatLine } from '@balance/core';
import { parseAmountText } from '../expenses/money-input';
import type { ItemLineDraft } from '../expenses/split-draft';
import { partsOf, withParts } from './combine';
import type { ScanHandOff } from './hand-off';
import type { ReviewState } from './review';

/*
 * The duplicate check of a reading. A long receipt read from several photos can list a stretch of
 * lines twice. Core finds runs of two or more lines that repeat an earlier run line for line
 * (`findRepeatedRuns`); one repeated line is not marked, as the same item is often bought twice.
 * The form flags each copy as read twice (scan/flags); nothing is removed without a tap. It works
 * the same for camera photos and photos from the gallery: it looks only at the lines.
 */

/** A run of lines that looks like a second copy of an earlier run. */
export interface DuplicateGroup {
  /** Stable id: the key of the first copied line. */
  readonly id: string;
  /** Keys of the earlier lines and of their copies, in order. */
  readonly firstKeys: readonly string[];
  readonly copyKeys: readonly string[];
  /** Positions (1-based) of the first line of each run, for the message. */
  readonly firstAt: number;
  readonly copyAt: number;
}

/** The runs of the review's lines that repeat an earlier run. */
function duplicateGroups(state: ReviewState): DuplicateGroup[] {
  const lines = state.lines.map((line, i): RepeatLine => {
    const price = parseAmountText(line.price, state.currency);
    // A line with no amount matches nothing.
    if (!price.ok) return { name: `\u0000${i}`, amount: Number.NaN };
    return { name: line.name, amount: line.kind === 'discount' ? -price.amount : price.amount };
  });
  return findRepeatedRuns(lines).map((run) => {
    const keys = (from: number) => state.lines.slice(from, from + run.length).map((l) => l.key);
    const copyKeys = keys(run.copy);
    return {
      id: copyKeys[0] ?? String(run.copy),
      firstKeys: keys(run.first),
      copyKeys,
      firstAt: run.first + 1,
      copyAt: run.copy + 1,
    };
  });
}

/** What removing a copied run changes, for the person to judge which list is right. */
export interface CopyFacts {
  /** Items on the list (the sum of quantities), before and after. */
  itemsBefore: number;
  itemsAfter: number;
  /** What the items add up to, before and after, in minor units. */
  totalBefore: number;
  totalAfter: number;
  /** The receipt's own figures: the printed item count and total, or null when none was read. */
  printedItems: number | null;
  printedTotal: number | null;
}

/** The runs of the reading that repeat an earlier run, without those the person kept. */
export function copyRuns(form: ScanHandOff, review: ReviewState): DuplicateGroup[] {
  const kept = new Set(form.keptCopies);
  return duplicateGroups(review).filter((g) => !kept.has(g.id));
}

/** The form's places of the copy of `run`. */
function copyPlaceIds(form: ScanHandOff, run: DuplicateGroup): Set<string> {
  const keys = new Set(run.copyKeys);
  const places = form.draft.split.items.lines.flatMap(partsOf);
  return new Set(places.filter((p) => keys.has(form.lineKeys[p.id] ?? '')).map((p) => p.id));
}

/** "Remove the copy": the places of the copied run leave the form, and their quantities go. */
export function removeCopy(form: ScanHandOff, run: DuplicateGroup): ScanHandOff {
  const gone = copyPlaceIds(form, run);
  const { items } = form.draft.split;
  const lines = items.lines.flatMap((line) => {
    const made = withParts(
      line,
      partsOf(line).filter((p) => !gone.has(p.id)),
      form.currency,
    );
    return made === null ? [] : [made];
  });
  const split = { ...form.draft.split, items: { ...items, lines } };
  return { ...form, draft: { ...form.draft, split } };
}

/** "Keep both": the copy stays and is not flagged again. */
export function keepBoth(form: ScanHandOff, run: DuplicateGroup): ScanHandOff {
  return { ...form, keptCopies: [...(form.keptCopies ?? []), run.id] };
}

/**
 * The item count and total before and after "Remove the copy". `receiptTotal` is what the items
 * add up to now (the form's split evaluation); the copy's prices come off it. Null while it or a
 * price of the copy does not read.
 */
export function copyFacts(
  form: ScanHandOff,
  review: ReviewState,
  run: DuplicateGroup,
  receiptTotal: number | null,
): CopyFacts | null {
  if (receiptTotal === null) return null;
  const gone = copyPlaceIds(form, run);
  const places = form.draft.split.items.lines.flatMap(partsOf);
  const count = (list: readonly ItemLineDraft[]) => list.reduce((n, p) => n + (p.quantity ?? 1), 0);
  let off = 0;
  for (const place of places.filter((p) => gone.has(p.id))) {
    const price = parseAmountText(place.price, form.currency, { allowNegative: true });
    if (!price.ok) return null;
    off += price.amount;
  }
  return {
    itemsBefore: count(places),
    itemsAfter: count(places.filter((p) => !gone.has(p.id))),
    totalBefore: receiptTotal,
    totalAfter: receiptTotal - off,
    printedItems: review.printedItemCount,
    printedTotal: form.printedTotal,
  };
}
