import {
  compareMemberIds,
  dueOccurrencesOn,
  ESTIMATE_RUNS,
  estimateOf,
  type ExpenseRecord,
  nextOccurrences,
  type ProjectionState,
  RecurrenceError,
  type RecurrenceErrorCode,
  type RecurringRecord,
  recentRunAmounts,
  termsOn,
  type AmountCheck,
  checkAmount,
  checkExpenseFields,
  type ExpenseChecks,
  expenseFieldsOk,
  newPayersDraft,
  parseAmountText,
} from '@balance/core';
import {
  categoryById,
  type Frequency,
  IsoDate,
  MAX_RECURRING_CATCH_UP,
  newId,
  RecurringCreatedPayload,
} from '@balance/schema';
import { amountToInputText } from '../components/money';
import {
  draftFromSplit,
  evaluateSplit,
  newSplitDraft,
  type SplitDraft,
  type SplitEvaluation,
} from './expenses/split';
import { memberTones } from '../group/local';
import { selectableMembers } from './expenses/data';
import { queueChange, type Who } from '../group/queue';
import { t } from '../i18n';

/**
 * The reason core gives against a bill, or null: a bad schedule, or what the worker cannot post
 * (an item split, or an exact split with pro-rata; 04 Algorithms 8.4).
 */
export function billRuleProblem(bill: RecurringCreatedPayload): RecurrenceErrorCode | null {
  try {
    nextOccurrences(bill, null, 1);
  } catch (error) {
    if (error instanceof RecurrenceError) return error.code;
    throw error;
  }
  const method = bill.split?.method;
  return method === 'item' || (method === 'exact' && bill.pro_rata) ? 'SPLIT_UNSUPPORTED' : null;
}

export class RecurringInvalidError extends Error {
  constructor(readonly code: RecurrenceErrorCode) {
    super(code);
  }
}

/** How the amount of a bill moves (16 Dec): one amount, steps from dates, or varies each run. */
export type AmountMode = 'same' | 'steps' | 'varies';

/** Where a varying bill's estimate comes from: its last real bills, or a set amount (a Direct Debit). */
export type EstimateFrom = 'recent' | 'amount';

/** From a date (`YYYY-MM-DD`), a new amount. The payer and split stay the bill's. */
export interface StepDraft {
  from: string;
  amount: string;
}

/** The bill form as the person sees it. Amounts are text, dates `YYYY-MM-DD`. */
export interface RecurringDraft {
  title: string;
  amount: string;
  /** Each run converts it to the group currency at the rate of its date. */
  currency: string;
  payerId: string;
  categoryId: string;
  frequency: Frequency;
  anchor: string;
  /** Empty means the anchor day. Monthly and yearly only. */
  dayOfMonth: string;
  /** Empty for no end. */
  endDate: string;
  proRata: boolean;
  /** The preset that splits each run, or null for the bill's own `split`. */
  presetId: string | null;
  split: SplitDraft;
  amountMode: AmountMode;
  /** Oldest first. Saved in the `steps` mode only. */
  steps: StepDraft[];
  /** Saved in the `varies` mode only. */
  estimateFrom: EstimateFrom;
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
    categoryId: categoryById('other').entityId,
    frequency: 'monthly',
    anchor: input.date,
    dayOfMonth: '',
    endDate: '',
    proRata: false,
    presetId: null,
    split: newSplitDraft(input.participantIds),
    amountMode: 'same',
    steps: [],
    estimateFrom: 'recent',
  };
}

export function draftFromRecurring(data: RecurringCreatedPayload): RecurringDraft {
  const steps = data.steps ?? [];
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
    amountMode: data.varies === true ? 'varies' : steps.length > 0 ? 'steps' : 'same',
    steps: steps.map((s) => ({ from: s.from, amount: amountToInputText(s.amount, data.currency) })),
    estimateFrom: data.estimate_from ?? 'recent',
  };
}

/** The index of the step in force on `today`, or null for the bill's first amount. */
export function currentStep(steps: readonly StepDraft[], today: string): number | null {
  const index = steps.findLastIndex((step) => step.from <= today);
  return index < 0 ? null : index;
}

export function sortSteps(steps: readonly StepDraft[]): StepDraft[] {
  return [...steps].sort((a, b) => a.from.localeCompare(b.from));
}

/** Why the amount steps are not accepted: an amount, a date on or before the first date, or twice. */
export type StepsError = 'amount' | 'before' | 'twice';

/** The schedule part of a bill, as core reads it. */
type BillRule = Parameters<typeof dueOccurrencesOn>[0]['rule'];

/** `dateError` is the first date of the bill; a bill has one payer, so `payers` is null. */
export interface RecurringEvaluation extends AmountCheck, ExpenseChecks {
  dayError: 'invalid' | null;
  endError: 'invalid' | 'before' | null;
  /** The chosen preset is deleted or unknown. */
  presetError: boolean;
  stepsError: StepsError | null;
  /** The bill's own split. Not used while a preset is chosen. */
  split: SplitEvaluation;
  ruleError: RecurrenceErrorCode | null;
  payload: RecurringCreatedPayload | null;
  /** The schedule alone, once its dates are valid, so the form previews runs early. */
  rule: BillRule | null;
  valid: boolean;
}

function parseDay(text: string): number | null | 'invalid' {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const day = Number(trimmed);
  return /^\d{1,2}$/.test(trimmed) && day >= 1 && day <= 31 ? day : 'invalid';
}

function endErrorOf(end: string, anchor: string, anchorError: boolean) {
  if (end === '') return null;
  if (!IsoDate.safeParse(end).success) return 'invalid';
  return !anchorError && end < anchor ? 'before' : null;
}

/** A live preset, or an own split that adds up. */
function splitOkOf(draft: RecurringDraft, split: SplitEvaluation, total: number | null): boolean {
  const ownSplitOk =
    split.split !== null && split.error === null && Object.keys(split.fieldErrors).length === 0;
  // An exact split must add up to the amount, so it needs the amount.
  const splitReady = draft.split.method === 'exact' ? split.valid && total !== null : ownSplitOk;
  return splitReady && split.balance.kind !== 'short' && split.balance.kind !== 'over';
}

function billOf(candidate: unknown) {
  const parsed = RecurringCreatedPayload.safeParse(candidate);
  if (!parsed.success) return { payload: null, ruleError: 'EXPENSE_INVALID' as const };
  const ruleError = billRuleProblem(parsed.data);
  return { payload: ruleError === null ? parsed.data : null, ruleError };
}

function stepsOf(draft: RecurringDraft) {
  const amounts = draft.steps.map((step) => {
    const parsed = parseAmountText(step.amount, draft.currency);
    return parsed.ok ? parsed.amount : null;
  });
  if (draft.amountMode !== 'steps') return { amounts, error: null };
  const dates = draft.steps.map((step) => step.from);
  let error: StepsError | null = null;
  if (amounts.includes(null)) error = 'amount';
  else if (dates.some((d) => d <= draft.anchor)) error = 'before';
  else if (new Set(dates).size < dates.length) error = 'twice';
  return { amounts, error };
}

/** What the amount mode adds to the bill: its steps (each with the bill's terms), or that it varies. */
function amountModeFields(draft: RecurringDraft, amounts: (number | null)[], terms: object) {
  if (draft.amountMode === 'steps' && draft.steps.length > 0) {
    return { steps: draft.steps.map((s, i) => ({ from: s.from, amount: amounts[i], ...terms })) };
  }
  if (draft.amountMode !== 'varies') return {};
  return draft.estimateFrom === 'amount'
    ? { varies: true, estimate_from: 'amount' as const }
    : { varies: true };
}

/** Checks every field of the bill form. Money and splits come from core. */
export function evaluateRecurring(
  draft: RecurringDraft,
  ctx: { groupMemberIds: readonly string[]; livePresetIds: readonly string[] },
): RecurringEvaluation {
  const amount = checkAmount(draft.amount, draft.currency);
  const { total } = amount;
  const checks = checkExpenseFields(
    { title: draft.title, date: draft.anchor, payerId: draft.payerId, payers: newPayersDraft() },
    total,
    { currency: draft.currency, groupMemberIds: ctx.groupMemberIds },
  );
  const anchorError = checks.dateError;
  const day =
    draft.frequency === 'daily' || draft.frequency === 'weekly' ? null : parseDay(draft.dayOfMonth);
  const dayError = day === 'invalid' ? 'invalid' : null;
  const end = draft.endDate.trim();
  const endError = endErrorOf(end, draft.anchor, anchorError);
  const presetError = draft.presetId !== null && !ctx.livePresetIds.includes(draft.presetId);
  const split = evaluateSplit(draft.split, {
    total,
    refund: false,
    currency: draft.currency,
    groupMemberIds: ctx.groupMemberIds,
  });
  const steps = stepsOf(draft);
  const splitOk = draft.presetId !== null ? !presetError : splitOkOf(draft, split, total);
  const fieldsOk =
    total !== null &&
    steps.error === null &&
    expenseFieldsOk(checks) &&
    day !== 'invalid' &&
    endError === null &&
    splitOk;
  const rule =
    anchorError || day === 'invalid' || endError !== null
      ? null
      : {
          frequency: draft.frequency,
          anchor_date: draft.anchor,
          day_of_month: day,
          end_date: end === '' ? null : end,
        };
  let bill: ReturnType<typeof billOf> = { payload: null, ruleError: null };
  if (fieldsOk && rule !== null) {
    const terms = {
      payer_member_id: draft.payerId,
      preset_id: draft.presetId,
      split: draft.presetId === null ? split.split : null,
    };
    bill = billOf({
      title: draft.title.trim(),
      amount: total,
      currency: draft.currency,
      ...terms,
      category_id: draft.categoryId,
      ...rule,
      pro_rata: draft.proRata,
      ...amountModeFields(draft, steps.amounts, terms),
    });
  } else if (draft.presetId === null && draft.proRata && draft.split.method === 'exact') {
    // Tell the person at once, before the other fields are complete.
    bill = { payload: null, ruleError: 'SPLIT_UNSUPPORTED' };
  }
  return {
    ...amount,
    ...checks,
    dayError,
    endError,
    presetError,
    stepsError: steps.error,
    split,
    ruleError: bill.ruleError,
    payload: bill.payload,
    rule,
    valid: bill.payload !== null,
  };
}

function check(payload: RecurringCreatedPayload): void {
  const code = billRuleProblem(payload);
  if (code !== null) throw new RecurringInvalidError(code);
}

/** Returns the new bill ID. */
export async function createRecurring(who: Who, payload: RecurringCreatedPayload): Promise<string> {
  check(payload);
  const billId = newId();
  await queueChange(who, 'recurring', 'created', { id: billId, version: 0 }, payload);
  return billId;
}

/** `baseVersion` is the version the form opened with, so a change from elsewhere conflicts. */
export async function updateRecurring(
  who: Who,
  billId: string,
  baseVersion: number,
  payload: RecurringCreatedPayload,
): Promise<void> {
  check(payload);
  await queueChange(who, 'recurring', 'updated', { id: billId, version: baseVersion }, payload);
}

export const pauseRecurring = (who: Who, bill: RecurringRecord) =>
  queueChange(who, 'recurring', 'paused', bill);

/** Runs before `resumeFrom` are skipped for good. */
export const resumeRecurring = (who: Who, bill: RecurringRecord, resumeFrom: string) =>
  queueChange(who, 'recurring', 'resumed', bill, { resume_from: resumeFrom });

/** Expenses the bill already posted stay. */
export const deleteRecurring = (who: Who, bill: RecurringRecord) =>
  queueChange(who, 'recurring', 'deleted', bill);

/** A new bill, or an edit of `bill` from the version it opened with. */
export async function saveRecurring(
  who: Who,
  bill: { id: string; version: number } | undefined,
  payload: RecurringCreatedPayload,
): Promise<void> {
  if (bill === undefined) await createRecurring(who, payload);
  else await updateRecurring(who, bill.id, bill.version, payload);
}

export function recurringSaveError(error: unknown): string {
  return error instanceof RecurringInvalidError
    ? t.recurring.issues[error.code]
    : t.common.changeNotSaved;
}

/** Bills that are not deleted, by title, then ID. */
export function liveBills(state: ProjectionState): RecurringRecord[] {
  return Object.values(state.recurring)
    .filter((b) => !b.deleted)
    .sort((a, b) => a.data.title.localeCompare(b.data.title) || compareMemberIds(a.id, b.id));
}

const STATUS_ORDER = { active: 0, paused: 1, ended: 2 };

/** The list's order: live bills with their schedules, active ones first, then paused, then ended. */
export function listedBills(
  state: ProjectionState,
  today: string,
): { bill: RecurringRecord; schedule: BillSchedule }[] {
  return liveBills(state)
    .map((bill) => ({ bill, schedule: billSchedule(state, bill, today) }))
    .sort((a, b) => STATUS_ORDER[a.schedule.status] - STATUS_ORDER[b.schedule.status]);
}

/**
 * The latest `occurrence_date` among the local expenses of the bill. Deleted expenses count, like
 * on the server: a run that was deleted does not post again.
 */
export function lastPostedRun(state: ProjectionState, billId: string): string | null {
  let last: string | null = null;
  for (const expense of Object.values(state.expenses)) {
    const { recurring_bill_id: bill, occurrence_date: date } = expense.data;
    if (bill === billId && date !== null && (last === null || date > last)) last = date;
  }
  return last;
}

export interface BillSchedule {
  status: 'active' | 'paused' | 'ended';
  /** A due run that waits for the worker, or the next future run. */
  next: string | null;
  /** The next run and the two after it. Empty when paused or ended. */
  upcoming: string[];
  /** `next` is today or earlier: the worker adds it on its next tick. */
  due: boolean;
  /** Core cannot read the rule: the list shows no dates. */
  broken: boolean;
}

/** Status and next dates of a bill, offline, by the worker's rules (core `dueOccurrencesOn`). */
export function billSchedule(
  state: ProjectionState,
  bill: RecurringRecord,
  today: string,
): BillSchedule {
  const none = { next: null, upcoming: [], due: false, broken: false };
  try {
    const result = dueOccurrencesOn({
      rule: bill.data,
      status: { paused: bill.paused, resumeFrom: bill.resumeFrom },
      lastPosted: lastPostedRun(state, bill.id),
      today,
      limit: 1,
    });
    if (bill.paused) return { status: 'paused', ...none };
    const next = result.due[0] ?? result.nextDue;
    if (next === null) return { status: 'ended', ...none };
    const upcoming = [next, ...nextOccurrences(bill.data, next, 2)];
    return { status: 'active', next, upcoming, due: next <= today, broken: false };
  } catch (error) {
    if (!(error instanceof RecurrenceError)) throw error;
    return { status: bill.paused ? 'paused' : 'active', ...none, broken: true };
  }
}

/**
 * Runs that are due today and not posted yet: for a new bill with a past first date, the expenses
 * that appear at once. `capped` when the worker's catch-up cap cuts them.
 */
export function pastRuns(
  rule: BillRule,
  status: { paused: boolean; resumeFrom: string | null },
  lastPosted: string | null,
  today: string,
): { count: number; capped: boolean } {
  const result = dueOccurrencesOn({
    rule,
    status,
    lastPosted,
    today,
    limit: MAX_RECURRING_CATCH_UP,
  });
  return { count: result.due.length, capped: result.truncated };
}

/** The next three runs on or after `today`, after the last posted one. */
export function previewDates(rule: BillRule, lastPosted: string | null, today: string): string[] {
  const all = nextOccurrences(rule, lastPosted, MAX_RECURRING_CATCH_UP);
  return all.filter((d) => d >= today).slice(0, 3);
}

/** What the editor shows under the form: runs that post at once, and the next runs. */
export function runPreview(
  state: ProjectionState,
  { rule, payload, total }: Pick<RecurringEvaluation, 'rule' | 'payload' | 'total'>,
  draft: Pick<RecurringDraft, 'amountMode' | 'estimateFrom'>,
  bill: RecurringRecord | undefined,
  today: string,
): { past: ReturnType<typeof pastRuns> | null; runs: { date: string; amount: number | null }[] } {
  if (rule === null) return { past: null, runs: [] };
  const lastPosted = bill ? lastPostedRun(state, bill.id) : null;
  const status = bill
    ? { paused: bill.paused, resumeFrom: bill.resumeFrom }
    : { paused: false, resumeFrom: null };
  const usual =
    draft.amountMode === 'varies'
      ? billEstimate(state, bill, draft.estimateFrom, total, today).amount
      : total;
  // Steps change the amount from a date, so it is known once the whole bill reads.
  const amountOn = (date: string) => {
    if (draft.amountMode !== 'steps') return usual;
    return payload === null ? null : termsOn(payload, date).amount;
  };
  return {
    past: pastRuns(rule, status, lastPosted, today),
    runs: previewDates(rule, lastPosted, today).map((date) => ({ date, amount: amountOn(date) })),
  };
}

/**
 * What a varying bill counts for each run: the average of its last real bills, else its amount;
 * always its amount when the estimate comes from a set amount. `from` counts the real bills.
 */
export function billEstimate(
  state: ProjectionState,
  bill: RecurringRecord | undefined,
  estimateFrom: EstimateFrom,
  total: number | null,
  today: string,
): { amount: number | null; from: number } {
  if (estimateFrom === 'amount') return { amount: total, from: 0 };
  const recent = bill === undefined ? [] : recentRunAmounts(state, bill.id, today);
  const from = Math.min(recent.length, ESTIMATE_RUNS);
  return { amount: from === 0 ? total : estimateOf(recent, total ?? 0), from };
}

export function billPeople(state: ProjectionState) {
  return { members: selectableMembers(state), tones: memberTones(state) };
}

/** The bill that made an expense; `title` is null when the bill is deleted. */
export function billOfExpense(
  state: ProjectionState,
  expense: ExpenseRecord,
): { id: string; title: string | null; frequency: Frequency; varies: boolean } | null {
  const id = expense.data.recurring_bill_id;
  if (id === null) return null;
  const bill = state.recurring[id];
  return {
    id,
    title: bill !== undefined && !bill.deleted ? bill.data.title : null,
    frequency: bill?.data.frequency ?? 'monthly',
    varies: bill?.data.varies === true,
  };
}

/** How many real bills the estimate of a run averages: up to 3 before its date, none for a set amount. */
export function estimateBasis(state: ProjectionState, expense: ExpenseRecord): number {
  const id = expense.data.recurring_bill_id;
  const date = expense.data.occurrence_date;
  if (id === null || date === null) return 0;
  if (state.recurring[id]?.data.estimate_from === 'amount') return 0;
  return Math.min(recentRunAmounts(state, id, date).length, ESTIMATE_RUNS);
}

export interface BillSummary {
  /** The amount in force today: its step, or the estimate when the bill varies. */
  amount: number;
  varies: boolean;
  /** Runs that are expenses now (not deleted), and the date of the first one. */
  runs: number;
  firstRun: string | null;
}

export function billSummary(
  state: ProjectionState,
  bill: RecurringRecord,
  today: string,
): BillSummary {
  const amount = termsOn(bill.data, today).amount;
  const varies = bill.data.varies === true;
  const dates = Object.values(state.expenses).flatMap((e) =>
    !e.deleted && e.data.recurring_bill_id === bill.id && e.data.occurrence_date !== null
      ? [e.data.occurrence_date]
      : [],
  );
  return {
    amount:
      varies && bill.data.estimate_from !== 'amount'
        ? estimateOf(recentRunAmounts(state, bill.id, today), amount)
        : amount,
    varies,
    runs: dates.length,
    firstRun: dates.length === 0 ? null : dates.reduce((a, b) => (b < a ? b : a)),
  };
}
