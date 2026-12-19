import { receiptSplitInputs } from '@balance/core';
import { newId } from '@balance/schema';
import { newExpenseDraft, type ExpenseDraft } from '../expenses/expense-draft';
import { amountToInputText } from '../../components/money';
import { itemsGap, type ItemsGap } from '../expenses/items-card';
import { hasServiceCharge } from '../expenses/service-split';
import {
  draftFromSplit,
  newItemLine,
  type ItemLineDraft,
  type SplitDraft,
} from '../expenses/split-draft';
import { combineSameItems } from './combine';
import { evaluateReview, type ReviewContext, type ReviewLine, type ReviewState } from './review';

/** A reading, handed to the expense form: the draft opens on Items with no one on the lines. */
export interface ScanHandOff {
  draft: ExpenseDraft;
  /** Currency of the receipt, the currency of the expense. */
  currency: string;
  /** Total printed on the receipt in minor units, or null when none was read. */
  printedTotal: number | null;
  /**
   * The review line each draft line came from, by `ItemLineDraft.id` (of the part, for a combined
   * line), so the reader's flags of a line follow it into the form. A line made from no single
   * review line has no entry.
   */
  lineKeys: Record<string, string>;
  /** What the save keeps of the photos: the switches of the receipt card. */
  keep: KeepChoices;
  /** Copied runs the person kept with "Keep both" (`DuplicateGroup.id`): not flagged again. */
  keptCopies?: string[];
}

/** "Keep the scanned lines", "Keep the whole redacted receipt", "Keep the original photos". */
export type KeepChoices = Pick<ReviewState, 'keepPicture' | 'keepWhole' | 'keepOriginals'>;

/**
 * The expense form's draft of a reading (Scan into Items): the title, date, category and payer of
 * the review, and its lines on the Items split with no one on them. When every field of the review
 * reads, core makes the lines exactly as a save would (coupons, quantities, tax codes, service);
 * otherwise each line keeps its text, so the person fixes it in the form. The same item read on
 * several places becomes one line (scan/combine); each place keeps its review line in `lineKeys`.
 */
export function scanDraftOf(state: ReviewState, ctx: ReviewContext): ScanHandOff {
  const evaluation = evaluateReview(state, ctx);
  const base = newExpenseDraft({ date: state.date, payerId: state.payerId, participantIds: [] });
  const { draft: receipt, check } = evaluation;
  const fromCore = receipt !== null && check !== null;
  const split: SplitDraft = fromCore
    ? draftFromSplit(
        { method: 'item', inputs: receiptSplitInputs(receipt) },
        state.currency,
        Object.fromEntries(receipt.lines.map((l) => [l.item_id, l.name])),
      )
    : { ...base.split, method: 'item', included: [], items: textItems(state) };
  const items = combineSameItems(split.items, state.currency);
  return {
    draft: {
      ...base,
      amount: fromCore ? amountToInputText(check.computed, state.currency) : '',
      title: state.title,
      categoryId: state.categoryId,
      categoryTouched: state.categoryTouched,
      payers: state.payers,
      split: { ...split, items },
    },
    currency: state.currency,
    printedTotal: fromCore ? receipt.statedTotal : null,
    lineKeys: lineKeysOf(state.lines, split.items.lines),
    keep: {
      keepPicture: state.keepPicture,
      keepWhole: state.keepWhole,
      keepOriginals: state.keepOriginals,
    },
  };
}

/** The Items of a review whose fields do not all read: each line and amount as typed. */
function textItems(state: ReviewState): SplitDraft['items'] {
  return {
    lines: state.lines.map((line) => ({
      id: newId(),
      name: line.name,
      price: line.kind === 'discount' && line.price !== '' ? `-${line.price}` : line.price,
      assignees: [],
      ...(line.taxCode === '' ? {} : { taxCode: line.taxCode }),
    })),
    discount: '',
    tax: state.tax,
    taxIncluded: state.taxIncluded,
    tip: state.tip,
    // The reading's service charge is the form's one fee, unnamed.
    fees: hasServiceCharge(state.service, state.currency)
      ? [{ id: newId(), name: '', amount: state.service, split: state.serviceSplit }]
      : [],
  };
}

/**
 * Pairs the draft lines with the review lines in order. Core folds discount lines into the
 * receipt discount, so the pairing holds only while both lists are as long; else it is empty.
 */
function lineKeysOf(
  review: readonly ReviewLine[],
  lines: readonly ItemLineDraft[],
): Record<string, string> {
  const items = review.length === lines.length ? review : review.filter((l) => l.kind === 'item');
  if (items.length !== lines.length) return {};
  return Object.fromEntries(
    lines.flatMap((line, i) => {
      const item = items[i];
      return item === undefined ? [] : [[line.id, item.key]];
    }),
  );
}

/*
 * The total check of a reading in the form: the printed total against what the items add up to
 * (`receiptTotal` of the form's split evaluation, null while a line does not read). A gap offers
 * two fixes: a line for the difference, so the items reach the printed total, or the sum of the
 * items as the amount, which sets the printed total aside.
 */

/** How the items stand against the printed total; `even` when either is unknown. */
export function printedTotalGap(form: ScanHandOff, receiptTotal: number | null): ItemsGap {
  return itemsGap(form.printedTotal, receiptTotal);
}

/** Adds a line named `name` for the difference, negative when the items are over the total. */
export function addDifferenceLine(
  form: ScanHandOff,
  receiptTotal: number | null,
  name: string,
): ScanHandOff {
  const gap = printedTotalGap(form, receiptTotal);
  if (gap.kind === 'even' || form.printedTotal === null) return form;
  const price = amountToInputText(gap.gap, form.currency);
  const line = { ...newItemLine(name), price: gap.kind === 'over' ? `-${price}` : price };
  const { draft } = form;
  const items = { ...draft.split.items, lines: [...draft.split.items.lines, line] };
  return {
    ...form,
    draft: {
      ...draft,
      amount: amountToInputText(form.printedTotal, form.currency),
      split: { ...draft.split, items },
    },
  };
}

/** Takes the sum of the items as the amount and sets the printed total aside. */
export function itemsSumAsAmount(form: ScanHandOff, receiptTotal: number | null): ScanHandOff {
  if (receiptTotal === null) return form;
  return {
    ...form,
    draft: { ...form.draft, amount: amountToInputText(receiptTotal, form.currency) },
    printedTotal: null,
  };
}
