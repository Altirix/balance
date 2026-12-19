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
} from '@balance/core';
import {
  categoryById,
  ClientEvent,
  type Frequency,
  IsoDate,
  MAX_RECURRING_CATCH_UP,
  newId,
  RecurringCreatedPayload,
} from '@balance/schema';
import { amountToInputText } from './expenses/format';
import { type AmountError, parseAmountText } from './expenses/money-input';
import {
  draftFromSplit,
  evaluateSplit,
  newSplitDraft,
  type SplitDraft,
  type SplitEvaluation,
} from './expenses/split-draft';
import { type TitleError, titleErrorOf } from './expenses/expense-draft';
import { buildEnvelope, type EventAuthor } from '../group/envelope';
import { queueEvent, type Who } from '../group/queue';
import { memberTones } from '../group/local';
import { selectableMembers, type MemberOption } from './expenses/members';
import { t } from '../i18n';

/**
 * The reason core gives against a bill, or null. Runs the schedule rule, so a bad date or day
 * shows up, and checks what the worker cannot post: an item split, or an
 * exact split together with pro-rata (04 Algorithms section 8.4).
 */
export function billRuleProblem(bill: RecurringCreatedPayload): RecurrenceErrorCode | null {
  try {
    nextOccurrences(bill, null, 1);
  } catch (error) {
    if (error instanceof RecurrenceError) return error.code;
    throw error;
  }
  if (bill.split?.method === 'item') return 'SPLIT_UNSUPPORTED';
  if (bill.split?.method === 'exact' && bill.pro_rata) return 'SPLIT_UNSUPPORTED';
  return null;
}

/** A bill that core refuses. `code` names the reason. */
export class RecurringInvalidError extends Error {
  readonly code: RecurrenceErrorCode;
  constructor(code: RecurrenceErrorCode) {
    super(code);
    this.code = code;
  }
}

/** Category that a new bill starts with. */
const DEFAULT_CATEGORY_ID = categoryById('other').entityId;

/** How the amount of a bill moves (16 Dec): one amount, steps from dates, or varies each run. */
export type AmountMode = 'same' | 'steps' | 'varies';

/** Where the estimate of a varying bill comes from: its last real bills, or a set amount (a Direct Debit). */
export type EstimateFrom = 'recent' | 'amount';

/** One amount step of the form: from a date, a new amount. The payer and split stay the bill's. */
export interface StepDraft {
  /** First run date of the step, `YYYY-MM-DD`. */
  from: string;
  /** Amount text, always positive. */
  amount: string;
}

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
  amountMode: AmountMode;
  /** Amount steps, oldest first. Only saved in the `steps` mode. */
  steps: StepDraft[];
  /** Only saved in the `varies` mode. */
  estimateFrom: EstimateFrom;
}

/** A new bill: monthly from `date`, equal split among the given members (the form gives none). */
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
    amountMode: 'same',
    steps: [],
    estimateFrom: 'recent',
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
    amountMode: amountModeOf(data),
    steps: (data.steps ?? []).map((step) => ({
      from: step.from,
      amount: amountToInputText(step.amount, data.currency),
    })),
    estimateFrom: data.estimate_from ?? 'recent',
  };
}

function amountModeOf(data: RecurringCreatedPayload): AmountMode {
  if (data.varies === true) return 'varies';
  return (data.steps ?? []).length > 0 ? 'steps' : 'same';
}

/**
 * The step in force on `today`: its index in `steps`, or null for the bill's first amount. The
 * big amount of the form edits this one.
 */
export function currentStep(steps: readonly StepDraft[], today: string): number | null {
  let index: number | null = null;
  steps.forEach((step, i) => {
    if (step.from <= today) index = i;
  });
  return index;
}

/** Steps sorted by date, oldest first, as the form keeps them. */
export function sortSteps(steps: readonly StepDraft[]): StepDraft[] {
  return [...steps].sort((a, b) => a.from.localeCompare(b.from));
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
/** Why the amount steps are not accepted: an amount, a date on or before the first date, or twice. */
export type StepsError = 'amount' | 'before' | 'twice';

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
  /** Amounts of the steps in minor units (null where not valid), and what is wrong with them. */
  stepAmounts: (number | null)[];
  stepsError: StepsError | null;
  /** The bill's own split, checked by core. Not used while a preset is chosen. */
  split: SplitEvaluation;
  /** A reason from core against the bill: item split, exact with pro-rata, bad rule. */
  ruleError: RecurrenceErrorCode | null;
  /** The payload to save, or null while anything is not valid. */
  payload: RecurringCreatedPayload | null;
  /**
   * The schedule alone, once its dates are valid: the form previews runs from it before the rest
   * (the split of a new bill) is filled in.
   */
  rule: BillRule | null;
  valid: boolean;
}

/** The schedule part of a bill, as core reads it. */
export type BillRule = Parameters<typeof dueOccurrencesOn>[0]['rule'];

function parseDay(text: string): number | null | 'invalid' {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (!/^\d{1,2}$/.test(trimmed)) return 'invalid';
  const day = Number(trimmed);
  return day >= 1 && day <= 31 ? day : 'invalid';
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

/** Each step's amount, then the first problem of the steps (in the `steps` mode only). */
function stepsOf(draft: RecurringDraft): { amounts: (number | null)[]; error: StepsError | null } {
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

/** What the amount mode adds to the bill: its steps, or that it varies and where from. */
function amountModeFields(
  draft: RecurringDraft,
  amounts: readonly (number | null)[],
  terms: {
    payer_member_id: string;
    preset_id: string | null;
    split: RecurringCreatedPayload['split'];
  },
) {
  if (draft.amountMode === 'steps' && draft.steps.length > 0) {
    return {
      steps: draft.steps.map((step, i) => ({ from: step.from, amount: amounts[i], ...terms })),
    };
  }
  if (draft.amountMode !== 'varies') return {};
  return draft.estimateFrom === 'amount'
    ? { varies: true, estimate_from: 'amount' as const }
    : { varies: true };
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
  const steps = stepsOf(draft);
  const fieldsOk =
    total !== null &&
    steps.error === null &&
    titleError === null &&
    !payerError &&
    !anchorError &&
    dayError === null &&
    endError === null &&
    splitOkOf(draft, split, total, presetError);
  let bill: ReturnType<typeof billOf> = { payload: null, ruleError: null };
  if (fieldsOk) {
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
      frequency: draft.frequency,
      anchor_date: draft.anchor,
      day_of_month: day === 'invalid' ? null : day,
      end_date: endText === '' ? null : endText,
      pro_rata: draft.proRata,
      ...amountModeFields(draft, steps.amounts, terms),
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
    stepAmounts: steps.amounts,
    stepsError: steps.error,
    split,
    ruleError: bill.ruleError,
    payload: bill.payload,
    rule:
      anchorError || dayError !== null || endError !== null || day === 'invalid'
        ? null
        : {
            frequency: draft.frequency,
            anchor_date: draft.anchor,
            day_of_month: day,
            end_date: endText === '' ? null : endText,
          },
    valid: bill.payload !== null,
  };
}

/** `recurring.created`: a new bill with a new entity ID. Base version is 0. */
function buildRecurringCreated(
  author: EventAuthor,
  billId: string,
  payload: RecurringCreatedPayload,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, billId, 0),
    type: 'recurring.created',
    entity_type: 'recurring',
    payload,
  });
}

/** `recurring.updated`: the full new state. `baseVersion` is the version the edit started from. */
function buildRecurringUpdated(
  author: EventAuthor,
  billId: string,
  baseVersion: number,
  payload: RecurringCreatedPayload,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, billId, baseVersion),
    type: 'recurring.updated',
    entity_type: 'recurring',
    payload,
  });
}

/** `recurring.paused`: no payload. The worker posts nothing while the bill is paused. */
function buildRecurringPaused(
  author: EventAuthor,
  billId: string,
  baseVersion: number,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, billId, baseVersion),
    type: 'recurring.paused',
    entity_type: 'recurring',
    payload: {},
  });
}

/** `recurring.resumed`: runs before `resumeFrom` never post. */
function buildRecurringResumed(
  author: EventAuthor,
  billId: string,
  baseVersion: number,
  resumeFrom: string,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, billId, baseVersion),
    type: 'recurring.resumed',
    entity_type: 'recurring',
    payload: { resume_from: resumeFrom },
  });
}

/** `recurring.deleted`: the tombstone. Expenses that the bill posted stay. */
function buildRecurringDeleted(
  author: EventAuthor,
  billId: string,
  baseVersion: number,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, billId, baseVersion),
    type: 'recurring.deleted',
    entity_type: 'recurring',
    payload: {},
  });
}

function author(who: Who, deviceId: string) {
  return { groupId: who.groupId, deviceId, authorMemberId: who.memberId };
}

function check(payload: RecurringCreatedPayload): void {
  const code = billRuleProblem(payload);
  if (code !== null) throw new RecurringInvalidError(code);
}

/** Save a new bill: `recurring.created`. Returns the new bill ID. */
export async function createRecurring(who: Who, payload: RecurringCreatedPayload): Promise<string> {
  const billId = newId();
  await queueEvent(who, (deviceId) => {
    check(payload);
    return buildRecurringCreated(author(who, deviceId), billId, payload);
  });
  return billId;
}

/** Save an edit: `recurring.updated`. `baseVersion` is the version the form opened with. */
export async function updateRecurring(
  who: Who,
  billId: string,
  baseVersion: number,
  payload: RecurringCreatedPayload,
): Promise<void> {
  await queueEvent(who, (deviceId) => {
    check(payload);
    return buildRecurringUpdated(author(who, deviceId), billId, baseVersion, payload);
  });
}

/** Pause a bill: `recurring.paused`. */
export async function pauseRecurring(who: Who, bill: RecurringRecord): Promise<void> {
  await queueEvent(who, (deviceId) =>
    buildRecurringPaused(author(who, deviceId), bill.id, bill.version),
  );
}

/** Resume a bill: `recurring.resumed`. Runs before `resumeFrom` are skipped for good. */
export async function resumeRecurring(
  who: Who,
  bill: RecurringRecord,
  resumeFrom: string,
): Promise<void> {
  await queueEvent(who, (deviceId) =>
    buildRecurringResumed(author(who, deviceId), bill.id, bill.version, resumeFrom),
  );
}

/** Delete a bill: `recurring.deleted`. Expenses it already posted stay. */
export async function deleteRecurring(who: Who, bill: RecurringRecord): Promise<void> {
  await queueEvent(who, (deviceId) =>
    buildRecurringDeleted(author(who, deviceId), bill.id, bill.version),
  );
}

/** Bills that are not deleted, by title (then ID, so the order is stable). */
export function liveBills(state: ProjectionState): RecurringRecord[] {
  return Object.values(state.recurring)
    .filter((b) => !b.deleted)
    .sort((a, b) => a.data.title.localeCompare(b.data.title) || compareMemberIds(a.id, b.id));
}

/**
 * The last run this device knows was posted: the latest `occurrence_date` among the local
 * expenses of the bill. Deleted expenses count, like the server: a run that was deleted does not
 * post again.
 */
export function lastPostedRun(state: ProjectionState, billId: string): string | null {
  let last: string | null = null;
  for (const expense of Object.values(state.expenses)) {
    const { recurring_bill_id: bill, occurrence_date: date } = expense.data;
    if (bill === billId && date !== null && (last === null || date > last)) last = date;
  }
  return last;
}

type BillStatus = 'active' | 'paused' | 'ended';

/** What the list shows about the schedule of one bill. */
export interface BillSchedule {
  status: BillStatus;
  /** Next run: a due run that waits for the worker, or the next future run. Null when none. */
  next: string | null;
  /** The next run and the two after it. Empty when paused or ended. */
  upcoming: string[];
  /** True when `next` is today or earlier: the worker adds it on its next tick. */
  due: boolean;
  /** Set when core cannot read the rule. The list shows no dates then. */
  broken: boolean;
}

/**
 * Status and next dates of a bill, computed on this device with no network. Same rules as the
 * worker (core `dueOccurrencesOn`): the first run after the last posted one and on or after
 * `resume_from`. Next is `due[0]` or else `nextDue`.
 */
export function billSchedule(
  state: ProjectionState,
  bill: RecurringRecord,
  today: string,
): BillSchedule {
  const lastPosted = lastPostedRun(state, bill.id);
  try {
    const result = dueOccurrencesOn({
      rule: bill.data,
      status: { paused: bill.paused, resumeFrom: bill.resumeFrom },
      lastPosted,
      today,
      limit: 1,
    });
    if (bill.paused) {
      return { status: 'paused', next: null, upcoming: [], due: false, broken: false };
    }
    const next = result.due[0] ?? result.nextDue;
    if (next === null)
      return { status: 'ended', next: null, upcoming: [], due: false, broken: false };
    const upcoming = [next, ...nextOccurrences(bill.data, next, 2)];
    return { status: 'active', next, upcoming, due: next <= today, broken: false };
  } catch (error) {
    if (!(error instanceof RecurrenceError)) throw error;
    return {
      status: bill.paused ? 'paused' : 'active',
      next: null,
      upcoming: [],
      due: false,
      broken: true,
    };
  }
}

/** How many runs the worker adds once the bill is saved, and whether the catch-up cap cuts it. */
export interface PastRuns {
  count: number;
  /** True when more than `MAX_RECURRING_CATCH_UP` runs are due. The rest follow later. */
  capped: boolean;
}

/**
 * Runs that are due today and not posted yet, counted with core. For a new bill with a first
 * date in the past this is the number of expenses that appear. The cap is the worker's cap.
 */
export function pastRuns(
  rule: BillRule,
  status: { paused: boolean; resumeFrom: string | null },
  lastPosted: string | null,
  today: string,
): PastRuns {
  const result = dueOccurrencesOn({
    rule,
    status,
    lastPosted,
    today,
    limit: MAX_RECURRING_CATCH_UP,
  });
  return { count: result.due.length, capped: result.truncated };
}

/** What the editor shows under the form: runs that post at once, and the next dates. */
export function runPreview(
  state: ProjectionState,
  rule: BillRule | null,
  bill: RecurringRecord | undefined,
  today: string,
): { past: PastRuns | null; dates: string[] } {
  if (rule === null) return { past: null, dates: [] };
  const lastPosted = bill ? lastPostedRun(state, bill.id) : null;
  const status = bill
    ? { paused: bill.paused, resumeFrom: bill.resumeFrom }
    : { paused: false, resumeFrom: null };
  return {
    past: pastRuns(rule, status, lastPosted, today),
    dates: previewDates(rule, lastPosted, today),
  };
}

/**
 * What a varying bill counts for each run: the average of its last real bills, else its amount;
 * always its amount when the estimate comes from a set amount (a Direct Debit).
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
  if (from === 0) return { amount: total, from };
  return { amount: estimateOf(recent, total ?? 0), from };
}

/** The members a bill can name, with their avatar tones. */
export function billPeople(state: ProjectionState): {
  members: MemberOption[];
  tones: Map<string, number>;
} {
  return { members: selectableMembers(state), tones: memberTones(state) };
}

/** Save the editor: a new bill, or an edit of `bill` from the version it opened with. */
export async function saveRecurring(
  who: Who,
  bill: { id: string; version: number } | undefined,
  payload: RecurringCreatedPayload,
): Promise<void> {
  if (bill === undefined) await createRecurring(who, payload);
  else await updateRecurring(who, bill.id, bill.version, payload);
}

/** Why a save failed, for the person: core's reason, or "not saved". */
export function recurringSaveError(error: unknown): string {
  return error instanceof RecurringInvalidError
    ? t.recurring.issues[error.code]
    : t.common.changeNotSaved;
}

/**
 * The next three dates for the form preview: runs on or after `today`, after the last posted
 * run. Runs before today are in the past runs note, not here.
 */
export function previewDates(rule: BillRule, lastPosted: string | null, today: string): string[] {
  const all = nextOccurrences(rule, lastPosted, MAX_RECURRING_CATCH_UP);
  return all.filter((d) => d >= today).slice(0, 3);
}

/** The bill that made an expense, when it is a live bill. Null for a manual expense. */
export function billOfExpense(
  state: ProjectionState,
  expense: ExpenseRecord,
): { id: string; title: string | null; frequency: Frequency; varies: boolean } | null {
  const id = expense.data.recurring_bill_id;
  if (id === null) return null;
  const bill = state.recurring[id];
  const live = bill !== undefined && !bill.deleted;
  return {
    id,
    title: live ? bill.data.title : null,
    frequency: bill?.data.frequency ?? 'monthly',
    varies: bill?.data.varies === true,
  };
}

/**
 * How many real bills the estimate of a run averages: up to 3 runs before its date, or none when
 * the bill counts a set amount.
 */
export function estimateBasis(state: ProjectionState, expense: ExpenseRecord): number {
  const id = expense.data.recurring_bill_id;
  const date = expense.data.occurrence_date;
  if (id === null || date === null) return 0;
  if (state.recurring[id]?.data.estimate_from === 'amount') return 0;
  return Math.min(recentRunAmounts(state, id, date).length, ESTIMATE_RUNS);
}

/** What the bill list shows about the amount and the runs of one bill (16 Dec). */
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
  let runs = 0;
  let firstRun: string | null = null;
  for (const expense of Object.values(state.expenses)) {
    const date = expense.data.occurrence_date;
    if (expense.deleted || expense.data.recurring_bill_id !== bill.id || date === null) continue;
    runs += 1;
    if (firstRun === null || date < firstRun) firstRun = date;
  }
  return {
    amount:
      varies && bill.data.estimate_from !== 'amount'
        ? estimateOf(recentRunAmounts(state, bill.id, today), amount)
        : amount,
    varies,
    runs,
    firstRun,
  };
}
