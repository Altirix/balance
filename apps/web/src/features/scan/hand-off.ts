import { type KnownNames, readableName, receiptSplitInputs } from '@balance/core';
import { newId } from '@balance/schema';
import { newExpenseDraft, type ExpenseDraft } from '../expenses/form';
import { amountToInputText } from '../../components/money';
import {
  draftFromSplit,
  hasServiceCharge,
  type ItemLineDraft,
  itemsGap,
  type ItemsGap,
  newItemLine,
  type SplitDraft,
} from '../expenses/split';
import { combineSameItems } from './combine';
import { evaluateReview, type ReviewLine, type ReviewState } from './review';

/** A reading, handed to the expense form: the draft opens on Items with no one on the lines. */
export interface ScanHandOff {
  draft: ExpenseDraft;
  currency: string;
  printedTotal: number | null;
  /** The review line of each draft line (of the part, for a combined line), so flags follow it. */
  lineKeys: Record<string, string>;
  keep: KeepChoices;
  /** Copied runs kept with "Keep both" (`DuplicateGroup.id`): not flagged again. */
  keptCopies?: string[];
}

export type KeepChoices = Pick<ReviewState, 'keepPicture' | 'keepWhole' | 'keepOriginals'>;

/**
 * The expense form's draft of a reading, its lines on the Items split with no one on them. When
 * every field reads, core makes the lines as a save would; otherwise each line keeps its text.
 * A line in receipt shorthand gets a readable name when it can be worked out.
 */
export function scanDraftOf(state: ReviewState, known: KnownNames = new Map()): ScanHandOff {
  const evaluation = evaluateReview(state);
  const base = newExpenseDraft({ date: state.date, payerId: state.payerId, participantIds: [] });
  const { draft: receipt, check } = evaluation;
  const fromCore = receipt !== null && check !== null;
  const split: SplitDraft = fromCore
    ? draftFromSplit(
        { method: 'item', inputs: receiptSplitInputs(receipt) },
        state.currency,
        Object.fromEntries(receipt.lines.map((l) => [l.item_id, { name: l.name }])),
      )
    : { ...base.split, method: 'item', included: [], items: textItems(state) };
  const items = combineSameItems(
    {
      ...split.items,
      lines: split.items.lines.map((line) => ({ ...line, ...namesOfRead(line.name, known) })),
    },
    state.currency,
  );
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

/** The names of a line read as `printed`: its readable name when there is one. */
export function namesOfRead(
  printed: string,
  known: KnownNames,
): Pick<ItemLineDraft, 'name' | 'printed' | 'namedBy'> {
  const name = readableName(printed, known);
  return { printed, name: name ?? printed, namedBy: name === null ? undefined : 'app' };
}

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
    fees: hasServiceCharge(state.service, state.currency)
      ? [{ id: newId(), name: '', amount: state.service, split: state.serviceSplit }]
      : [],
  };
}

/** Pairs the draft lines with the review lines in order (core folds discount lines away). */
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

/** The printed total against what the items add up to; `even` when either is unknown. */
export function printedTotalGap(form: ScanHandOff, receiptTotal: number | null): ItemsGap {
  return itemsGap(form.printedTotal, receiptTotal);
}

/** Adds a line for the difference, negative when the items are over the total. */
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

export function itemsSumAsAmount(form: ScanHandOff, receiptTotal: number | null): ScanHandOff {
  if (receiptTotal === null) return form;
  return {
    ...form,
    draft: { ...form.draft, amount: amountToInputText(receiptTotal, form.currency) },
    printedTotal: null,
  };
}
