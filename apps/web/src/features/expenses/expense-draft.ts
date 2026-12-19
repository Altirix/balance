import {
  convertExpenseLines,
  FxError,
  validateExpenseInvariants,
  negate,
  money,
  receiptFees,
  type InvariantViolation,
} from '@balance/core';
import {
  categoryById,
  ExpenseCreatedPayload,
  IsoDate,
  ItemId,
  MAX_TITLE_LENGTH,
  newId,
  type Item,
} from '@balance/schema';
import { nameProblem } from '../../group/name-check';
import { t } from '../../i18n';
import { amountToInputText } from './format';
import {
  evaluatePayers,
  leadPayer,
  payersFromLines,
  newPayersDraft,
  type PayersDraft,
  type PayersEvaluation,
} from './payers-draft';
import { parseAmountText, type AmountError } from './money-input';
import type { ReadyRate } from './rate-draft';
import {
  draftFromSplit,
  evaluateSplit,
  feeDraft,
  newSplitDraft,
  type ItemsDraft,
  type SplitDraft,
  type SplitEvaluation,
} from './split-draft';
import { extraAmount, feeAmounts } from './item-extras';
import { defaultServiceSplit } from './service-split';

/** Category that a new expense starts with. */
const DEFAULT_CATEGORY_ID = categoryById('other').entityId;

/** The add and edit form as the person sees it: text fields and choices. */
export interface ExpenseDraft {
  /**
   * Amount text, always positive. `refund` makes it negative (D31): set from a saved refund
   * entered on its own; new refunds come from Refund on a saved expense (D39).
   */
  amount: string;
  refund: boolean;
  title: string;
  /** The one payer, while `payers.several` is false. */
  payerId: string;
  /** The list of payers, while `payers.several` is true. */
  payers: PayersDraft;
  /** `YYYY-MM-DD` in the group time zone. */
  date: string;
  categoryId: string;
  /**
   * False while the category follows the description (D41). True once it is chosen by hand, and
   * for a saved expense, whose category never changes on its own.
   */
  categoryTouched: boolean;
  split: SplitDraft;
  /** False while the split is the default. A date change then recomputes the participants. */
  splitTouched: boolean;
  /** The preset the split came from (F07), or null. Saved as `preset_id`. */
  presetId: string | null;
  /** True once the person changed the split by hand. The form then stops re-applying the preset. */
  presetEdited: boolean;
}

export interface ExpenseContext {
  /** Currency of the amount. The group base currency unless `foreign` is given. */
  currency: string;
  groupMemberIds: readonly string[];
  /**
   * Set when `currency` is not the group base currency (F04): the base currency and the rate
   * from `chooseDraftRate` (rate-draft.ts). Base amounts then follow from the rate (section 4.3).
   */
  foreign?: { baseCurrency: string; rate: ReadyRate };
  /** A scanned receipt: lines nobody has yet save as an open receipt (I21). */
  openReceipt?: boolean;
}

/** A new expense: equal split among the given members, paid by `payerId`. */
export function newExpenseDraft(input: {
  date: string;
  payerId: string;
  participantIds: readonly string[];
}): ExpenseDraft {
  return {
    amount: '',
    refund: false,
    title: '',
    payerId: input.payerId,
    payers: newPayersDraft(),
    date: input.date,
    categoryId: DEFAULT_CATEGORY_ID,
    categoryTouched: false,
    split: newSplitDraft(input.participantIds),
    splitTouched: false,
    presetId: null,
    presetEdited: false,
  };
}

/**
 * Payer part of the form for a saved expense. Several payers open as the list, all lines intact:
 * an equal share of the total opens unpinned, any other lines open with every amount pinned.
 */
function payersFromExpense(
  data: ExpenseCreatedPayload,
  currency: string,
): Pick<ExpenseDraft, 'payerId' | 'payers'> {
  const several = data.payers.length > 1;
  const lead = leadPayer(data.payers) ?? data.payers[0]?.member_id ?? '';
  return {
    payerId: lead,
    payers: several ? payersFromLines(data.payers, data.amount, currency) : newPayersDraft(),
  };
}

/** Form values of a saved expense, for the edit screen. */
export function draftFromExpense(data: ExpenseCreatedPayload, currency: string): ExpenseDraft {
  const labels = Object.fromEntries(data.items.map((i) => [i.id, i.label]));
  return {
    amount: amountToInputText(data.amount, currency),
    refund: data.amount < 0,
    title: data.title,
    ...payersFromExpense(data, currency),
    date: data.expense_date,
    categoryId: data.category_id,
    categoryTouched: true,
    split:
      data.split.method === 'item'
        ? draftFromSplit(data.split, currency, labels)
        : {
            ...draftFromSplit(data.split, currency, labels),
            items: itemsFromRows(data.items, currency),
          },
    splitTouched: true,
    presetId: data.preset_id,
    // A saved split is never replaced by the preset on its own.
    presetEdited: true,
  };
}

export type TitleError = 'title' | 'titleLong' | 'titleChars';

export interface ExpenseEvaluation {
  /** Signed total in minor units, or null while the amount field is not valid. */
  total: number | null;
  amountError: { error: AmountError; digits: number } | null;
  titleError: TitleError | null;
  dateError: boolean;
  /** One payer: the chosen member is not in the group. */
  payerError: boolean;
  /** Several payers: the lines, checked by core. Null while one payer is chosen. */
  payers: PayersEvaluation | null;
  split: SplitEvaluation;
  valid: boolean;
}

/** Signed total from the amount text and the refund switch (D31). */
function signedTotal(draft: ExpenseDraft, currency: string) {
  const parsed = parseAmountText(draft.amount, currency);
  if (!parsed.ok)
    return { total: null, amountError: { error: parsed.error, digits: parsed.digits } };
  const total = draft.refund ? negate(money(parsed.amount, currency)).amount : parsed.amount;
  return { total, amountError: null };
}

/** The problem with a title (expense, recurring bill or scanned receipt), or null. */
export function titleErrorOf(text: string): TitleError | null {
  const title = text.trim();
  if (title === '') return 'title';
  if ([...title].length > MAX_TITLE_LENGTH) return 'titleLong';
  return nameProblem(title, MAX_TITLE_LENGTH) === 'chars' ? 'titleChars' : null;
}

/** Check every field of the form. The split is evaluated by core. */
export function evaluateExpense(draft: ExpenseDraft, ctx: ExpenseContext): ExpenseEvaluation {
  const { total, amountError } = signedTotal(draft, ctx.currency);
  const titleError = titleErrorOf(draft.title);
  const dateError = !IsoDate.safeParse(draft.date).success;
  const several = draft.payers.several;
  const payerError = !several && !ctx.groupMemberIds.includes(draft.payerId);
  const payers = several
    ? evaluatePayers(draft.payers, {
        total,
        currency: ctx.currency,
        groupMemberIds: ctx.groupMemberIds,
      })
    : null;
  const split = evaluateSplit(draft.split, {
    total,
    refund: draft.refund,
    currency: ctx.currency,
    groupMemberIds: ctx.groupMemberIds,
    ...(ctx.openReceipt === true ? { openReceipt: true } : {}),
  });
  return {
    total,
    amountError,
    titleError,
    dateError,
    payerError,
    payers,
    split,
    valid:
      amountError === null &&
      titleError === null &&
      !dateError &&
      !payerError &&
      (payers?.valid ?? true) &&
      split.valid,
  };
}

/** A fee with an amount, as the item rows save it. */
interface FeeRow {
  name?: string | undefined;
  amount: number;
}

/**
 * Tax, fee, and tip rows (and the discount of a non-item split), each when above 0. A fee row
 * is named after the fee, or "Service charge" when it has no name.
 */
function extraRows(amounts: { discount?: number; tax: number; fees: FeeRow[]; tip: number }) {
  const row = (kind: Item['kind'], label: string, amount = 0): Item[] =>
    amount > 0 ? [{ id: ItemId.parse(newId()), kind, label, amount, assignee_ids: [] }] : [];
  return [
    ...row('discount', t.common.discount, amounts.discount),
    ...row('tax', t.common.tax, amounts.tax),
    ...amounts.fees.flatMap((fee) =>
      row('service', fee.name ?? t.receipt.detail.service, fee.amount),
    ),
    ...row('tip', t.common.tipOrService, amounts.tip),
  ];
}

/**
 * Item rows of the expense. An item split saves its lines with who had each. Any other split
 * still saves the list the Items tab holds (a scanned receipt split equally), with no one on the
 * lines: each line with a name and a valid price, then the receipt's discount, tax, fees, tip.
 */
function itemRows(draft: SplitDraft, evaluation: SplitEvaluation, currency: string): Item[] {
  if (draft.method === 'item') {
    if (evaluation.split?.method !== 'item') return [];
    const { inputs } = evaluation.split;
    const rows = draft.items.lines.map((line, i) => ({
      id: inputs.items[i]?.item_id ?? ItemId.parse(newId()),
      kind: 'item' as const,
      label: line.name.trim(),
      amount: inputs.items[i]?.price ?? 0,
      assignee_ids: inputs.items[i]?.assignees.map((a) => a.member_id) ?? [],
    }));
    return [
      ...rows,
      ...extraRows({ tax: inputs.tax, fees: [...receiptFees(inputs)], tip: inputs.tip }),
    ];
  }
  const { items } = draft;
  const amountOf = (text: string) => {
    const parsed = parseAmountText(text, currency, { allowNegative: true });
    return parsed.ok ? parsed.amount : null;
  };
  const rows = items.lines.flatMap((line): Item[] => {
    const label = line.name.trim();
    const amount = amountOf(line.price);
    if (label === '' || amount === null) return [];
    return [{ id: ItemId.parse(line.id), kind: 'item', label, amount, assignee_ids: [] }];
  });
  if (rows.length === 0) return [];
  return [
    ...rows,
    ...extraRows({
      discount: extraAmount(items, 'discount', currency),
      tax: amountOf(items.tax) ?? 0,
      fees: feeAmounts(items, currency).map(({ fee, amount }) => ({
        ...(fee.name.trim() === '' ? {} : { name: fee.name.trim() }),
        amount,
      })),
      tip: extraAmount(items, 'tip', currency),
    }),
  ];
}

/**
 * The Items tab of a saved expense whose split is not an item split: the saved list, with no one
 * on the lines yet. Empty when the expense saved no item rows.
 */
function itemsFromRows(rows: readonly Item[], currency: string): ItemsDraft {
  const text = (kind: Item['kind']) => {
    const amount = rows.find((r) => r.kind === kind)?.amount ?? 0;
    return amount === 0 ? '' : amountToInputText(amount, currency);
  };
  return {
    lines: rows
      .filter((r) => r.kind === 'item')
      .map((r) => ({
        id: r.id,
        name: r.label,
        price: `${r.amount < 0 ? '-' : ''}${amountToInputText(r.amount, currency)}`,
        assignees: [],
      })),
    discount: text('discount'),
    tax: text('tax'),
    taxIncluded: false,
    tip: text('tip'),
    // A fee row saved under the plain name is an unnamed fee.
    fees: rows
      .filter((r) => r.kind === 'service')
      .map((r) => ({
        ...feeDraft({ amount: r.amount, split: defaultServiceSplit() }, currency),
        name: r.label === t.receipt.detail.service ? '' : r.label,
      })),
  };
}

export class ExpenseDraftError extends Error {}

type BaseLine = { member_id: string; amount: number; base_amount: number };

interface RateFields {
  rate?: string;
  rate_source?: string;
  rate_date?: string;
  base_amount?: number;
}

/**
 * Rate fields of the payload, and the payer and share lines with their base amounts. Same
 * currency: no fields, and base amounts equal amounts (rate 1, I12). Foreign: the chosen rate,
 * its source and date, and base values from `convertExpenseLines`.
 */
function foreignRate(
  ctx: ExpenseContext,
  total: number,
  lines: { payers: BaseLine[]; shares: BaseLine[] },
): { fields: RateFields; payers: BaseLine[]; shares: BaseLine[] } {
  const foreign = ctx.foreign;
  if (foreign === undefined || foreign.baseCurrency === ctx.currency)
    return { fields: {}, ...lines };
  let converted;
  try {
    converted = convertExpenseLines({
      amount: total,
      currency: ctx.currency,
      baseCurrency: foreign.baseCurrency,
      rate: foreign.rate.rate,
      ...lines,
    });
  } catch (error) {
    if (error instanceof FxError) throw new ExpenseDraftError(error.message);
    throw error;
  }
  return {
    fields: {
      rate: foreign.rate.rate,
      rate_source: foreign.rate.source,
      ...(foreign.rate.rateDate === null ? {} : { rate_date: foreign.rate.rateDate }),
      base_amount: converted.base_amount,
    },
    payers: converted.payers,
    shares: converted.shares,
  };
}

/**
 * Build the full expense state for `expense.created` or `expense.updated`.
 * Same-currency expense: rate 1, base amounts equal amounts (I12). `base` is the saved expense
 * when editing, so fields this form does not edit (note, recurring link) stay.
 * Throws `ExpenseDraftError` when the draft is not valid or breaks an invariant.
 */
export function buildExpensePayload(
  draft: ExpenseDraft,
  ctx: ExpenseContext,
  base?: ExpenseCreatedPayload,
): ExpenseCreatedPayload {
  const evaluation = evaluateExpense(draft, ctx);
  const { total, split } = evaluation;
  if (!evaluation.valid || total === null || split.split === null || split.shares === null) {
    throw new ExpenseDraftError('The expense is not valid');
  }
  const payerLines = evaluation.payers
    ? evaluation.payers.lines
    : [{ member_id: draft.payerId, amount: total }];
  if (payerLines === null) throw new ExpenseDraftError('The payers are not valid');
  // An open receipt's shares are its payer lines until every line has a member (I21).
  const shareLines = split.open === true ? payerLines : split.shares;
  const withBase = (l: { member_id: string; amount: number }) => ({ ...l, base_amount: l.amount });
  const {
    fields: rateFields,
    payers,
    shares,
  } = foreignRate(ctx, total, {
    payers: payerLines.map(withBase),
    shares: shareLines.map(withBase),
  });
  const candidate: Record<string, unknown> = {
    recurring_bill_id: null,
    occurrence_date: null,
    note: null,
    ...base,
    preset_id: draft.presetId,
    title: draft.title.trim(),
    expense_date: draft.date,
    category_id: draft.categoryId,
    amount: total,
    currency: ctx.currency,
    rate: '1',
    rate_source: 'provider',
    base_amount: total,
    payers,
    split: split.split,
    shares,
    items: itemRows(draft.split, split, ctx.currency),
    ...rateFields,
  };
  if (rateFields.rate_date === undefined) delete candidate.rate_date;
  // A new amount on a run of a varying bill is the real bill: it stops being an estimate.
  if (base?.estimate === true && total !== base.amount) delete candidate.estimate;
  const parsed = ExpenseCreatedPayload.safeParse(candidate);
  if (!parsed.success) throw new ExpenseDraftError(parsed.error.message);
  const violations: InvariantViolation[] = validateExpenseInvariants(parsed.data, {
    baseCurrency: ctx.foreign?.baseCurrency ?? ctx.currency,
  });
  if (violations.length > 0) throw new ExpenseDraftError(violations[0]?.message ?? 'Invalid');
  return parsed.data;
}
