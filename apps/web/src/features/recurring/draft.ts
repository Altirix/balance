import type { RecurrenceErrorCode } from '@balance/core';
import {
  IsoDate,
  MAX_TITLE_LENGTH,
  RecurringCreatedPayload,
  categoryById,
  type Frequency,
} from '@balance/schema';
import { nameProblem } from '../../group/name-check';
import { amountToInputText } from '../expenses/format';
import { parseAmountText, type AmountError } from '../expenses/money-input';
import {
  draftFromSplit,
  evaluateSplit,
  newSplitDraft,
  type SplitDraft,
  type SplitEvaluation,
} from '../expenses/split-draft';
import type { TitleError } from '../expenses/expense-draft';
import { billRuleProblem } from './check';

/** Category that a new bill starts with. */
const DEFAULT_CATEGORY_ID = categoryById('other').entityId;

/** The bill form as the person sees it: text fields and choices. */
export interface RecurringDraft {
  title: string;
  /** Amount text, always positive. */
  amount: string;
  /** Currency of the bill. Each run converts it to the group currency at the rate of its date. */
  currency: string;
  payerId: string;
  categoryId: string;
  frequency: Frequency;
  /** First date (the anchor), `YYYY-MM-DD`. */
  anchor: string;
  /** Day of month text. Empty means the anchor day. Monthly and yearly only. */
  dayOfMonth: string;
  /** Last date a run may have. Empty for no end. */
  endDate: string;
  proRata: boolean;
  /** The preset that gives the split, or null for the bill's own split. */
  presetId: string | null;
  /** The bill's own split. Not used while a preset is chosen. */
  split: SplitDraft;
}

/** A new bill: monthly from `date`, equal split among the given members. */
export function newRecurringDraft(input: {
  currency: string;
  date: string;
  payerId: string;
  participantIds: readonly string[];
}): RecurringDraft {
  return {
    title: '',
    amount: '',
    currency: input.currency,
    payerId: input.payerId,
    categoryId: DEFAULT_CATEGORY_ID,
    frequency: 'monthly',
    anchor: input.date,
    dayOfMonth: '',
    endDate: '',
    proRata: false,
    presetId: null,
    split: newSplitDraft(input.participantIds),
  };
}

/** Form values of a saved bill, for the edit screen. */
export function draftFromRecurring(data: RecurringCreatedPayload): RecurringDraft {
  return {
    title: data.title,
    amount: amountToInputText(data.amount, data.currency),
    currency: data.currency,
    payerId: data.payer_member_id,
    categoryId: data.category_id,
    frequency: data.frequency,
    anchor: data.anchor_date,
    dayOfMonth: data.day_of_month === null ? '' : String(data.day_of_month),
    endDate: data.end_date ?? '',
    proRata: data.pro_rata,
    presetId: data.preset_id,
    split: data.split === null ? newSplitDraft([]) : draftFromSplit(data.split, data.currency, {}),
  };
}

export interface RecurringContext {
  groupMemberIds: readonly string[];
  /** IDs of presets that are not deleted. */
  livePresetIds: readonly string[];
}

/** Why the day of month is not accepted. */
type DayError = 'invalid';
/** Why the end date is not accepted. */
type EndError = 'invalid' | 'before';

export interface RecurringEvaluation {
  /** Amount in minor units, or null while the field is not valid. */
  total: number | null;
  amountError: { error: AmountError; digits: number } | null;
  titleError: TitleError | null;
  payerError: boolean;
  anchorError: boolean;
  dayError: DayError | null;
  endError: EndError | null;
  /** The chosen preset is deleted or unknown. */
  presetError: boolean;
  /** The bill's own split, checked by core. Not used while a preset is chosen. */
  split: SplitEvaluation;
  /** A reason from core against the bill: item split, exact with pro-rata, bad rule. */
  ruleError: RecurrenceErrorCode | null;
  /** The payload to save, or null while anything is not valid. */
  payload: RecurringCreatedPayload | null;
  valid: boolean;
}

function parseDay(text: string): number | null | 'invalid' {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (!/^\d{1,2}$/.test(trimmed)) return 'invalid';
  const day = Number(trimmed);
  return day >= 1 && day <= 31 ? day : 'invalid';
}

function titleErrorOf(text: string): TitleError | null {
  const title = text.trim();
  if (title === '') return 'title';
  if ([...title].length > MAX_TITLE_LENGTH) return 'titleLong';
  return nameProblem(title, MAX_TITLE_LENGTH) === 'chars' ? 'titleChars' : null;
}

/** The end date: not a date, or before the first run. */
function endErrorOf(endText: string, anchor: string, anchorError: boolean): EndError | null {
  if (endText === '') return null;
  if (!IsoDate.safeParse(endText).success) return 'invalid';
  return !anchorError && endText < anchor ? 'before' : null;
}

/** The split is fine: a live preset, or an own split that adds up. */
function splitOkOf(
  draft: RecurringDraft,
  split: SplitEvaluation,
  total: number | null,
  presetError: boolean,
): boolean {
  if (draft.presetId !== null) return !presetError;
  const ownSplitOk =
    split.split !== null && split.error === null && Object.keys(split.fieldErrors).length === 0;
  // An exact split must add up to the amount, so it needs the amount.
  const splitReady = draft.split.method === 'exact' ? split.valid && total !== null : ownSplitOk;
  return splitReady && split.balance.kind !== 'short' && split.balance.kind !== 'over';
}

/** The bill for core, or why core refuses its rule. */
function billOf(candidate: unknown): {
  payload: RecurringCreatedPayload | null;
  ruleError: RecurrenceErrorCode | null;
} {
  const parsed = RecurringCreatedPayload.safeParse(candidate);
  if (!parsed.success) return { payload: null, ruleError: 'EXPENSE_INVALID' };
  const ruleError = billRuleProblem(parsed.data);
  return { payload: ruleError === null ? parsed.data : null, ruleError };
}

/** Check every field of the bill form. Money and splits come from core. */
export function evaluateRecurring(
  draft: RecurringDraft,
  ctx: RecurringContext,
): RecurringEvaluation {
  const parsed = parseAmountText(draft.amount, draft.currency);
  const total = parsed.ok ? parsed.amount : null;
  const amountError = parsed.ok ? null : { error: parsed.error, digits: parsed.digits };
  const titleError = titleErrorOf(draft.title);
  const payerError = !ctx.groupMemberIds.includes(draft.payerId);
  const anchorError = !IsoDate.safeParse(draft.anchor).success;
  const day = draft.frequency === 'weekly' ? null : parseDay(draft.dayOfMonth);
  const dayError: DayError | null = day === 'invalid' ? 'invalid' : null;
  const endText = draft.endDate.trim();
  const endError = endErrorOf(endText, draft.anchor, anchorError);
  const presetError = draft.presetId !== null && !ctx.livePresetIds.includes(draft.presetId);
  const split = evaluateSplit(draft.split, {
    total,
    refund: false,
    currency: draft.currency,
    groupMemberIds: ctx.groupMemberIds,
  });
  const fieldsOk =
    total !== null &&
    titleError === null &&
    !payerError &&
    !anchorError &&
    dayError === null &&
    endError === null &&
    splitOkOf(draft, split, total, presetError);
  let bill: ReturnType<typeof billOf> = { payload: null, ruleError: null };
  if (fieldsOk) {
    bill = billOf({
      title: draft.title.trim(),
      amount: total,
      currency: draft.currency,
      payer_member_id: draft.payerId,
      preset_id: draft.presetId,
      split: draft.presetId === null ? split.split : null,
      category_id: draft.categoryId,
      frequency: draft.frequency,
      anchor_date: draft.anchor,
      day_of_month: day === 'invalid' ? null : day,
      end_date: endText === '' ? null : endText,
      pro_rata: draft.proRata,
    });
  } else if (draft.presetId === null && draft.proRata && draft.split.method === 'exact') {
    // Tell the person at once, before the other fields are complete.
    bill = { payload: null, ruleError: 'SPLIT_UNSUPPORTED' };
  }
  return {
    total,
    amountError,
    titleError,
    payerError,
    anchorError,
    dayError,
    endError,
    presetError,
    split,
    ruleError: bill.ruleError,
    payload: bill.payload,
    valid: bill.payload !== null,
  };
}
