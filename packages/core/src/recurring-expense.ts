import { at } from './lookup';
import { asMemberId } from './ids';
import {
  ExpenseCreatedPayload,
  MAX_WEIGHT_THOUSANDTHS,
  type PresetSplit,
  type RecurringCreatedPayload,
  type Split,
} from '@balance/schema';
import {
  convertExpenseLines,
  FxError,
  type LockedRate,
  rateDateInWindow,
  SAME_CURRENCY_RATE,
} from './fx';
import { allocate, compareMemberIds } from './money/allocate';
import { MoneyError } from './money/errors';
import { applyPresetSplit } from './preset';
import { splitMemberIds, validateExpenseInvariants } from './projection/invariants';
import { computeShares } from './split/compute';
import { SplitError } from './split/errors';
import { RecurrenceError } from './calendar';
import { isOccurrence } from './recurrence';
import type { ProjectionState } from './projection/state';
/** Roster facts for one run. The roster module computes them; this module only reads them. */
export interface OccurrenceRoster {
  /** Members active on the run date (D15, section 6.1). */
  readonly activeMemberIds: ReadonlySet<string> | readonly string[];
  /**
   * Pro-rata bills only: active days of each member in the billing period of the run
   * (section 6.4, see `occurrencePeriod`). A member that is not in the map has 0 days.
   */
  readonly activeDays?: ReadonlyMap<string, number>;
}

export interface OccurrenceExpenseInput {
  /** ID of the recurring bill. */
  readonly billId: string;
  /** Current bill state (`RecurringRecord.data`). */
  readonly bill: RecurringCreatedPayload;
  /** The run date. It becomes the expense date and the occurrence date (section 8.1). */
  readonly occurrenceDate: string;
  readonly baseCurrency: string;
  /** Split of the preset that `bill.preset_id` names. Required when it is set. */
  readonly preset?: PresetSplit | null;
  readonly roster: OccurrenceRoster;
  /**
   * Locked rate of the run date for a bill in another currency than the base currency (D11):
   * the result of `lockRate` or `chooseRate`. `rateDate` is the published date of the rate,
   * which can be earlier than the run date (Friday's rate for a Saturday run, D12); it becomes
   * `rate_date`. Ignored for a bill in the base currency. Without it a foreign currency bill
   * throws `CURRENCY_CONVERSION_UNSUPPORTED`.
   */
  readonly rate?: Pick<LockedRate, 'rate' | 'source' | 'rateDate'> | null;
  /**
   * A bill whose amount varies (`varies`): the real amounts of its latest runs before this one,
   * newest first (`recentRunAmounts`). The run posts their average as an estimate.
   */
  readonly recentAmounts?: readonly number[];
}

/** The expense for one run, with notes for the activity log. */
export interface OccurrenceExpense {
  /** Payload for `expense.created`, parsed by the schema and checked against the invariants. */
  readonly payload: ExpenseCreatedPayload;
  /** Template members left out because they are not active (or have 0 active days). */
  readonly droppedMemberIds: readonly string[];
  /** True when no template member could take a share and the section 6.2 fallback was used. */
  readonly fallbackEqual: boolean;
}

interface ResolvedSplit {
  readonly split: Split;
  readonly dropped: string[];
  readonly fallbackEqual: boolean;
  /** Shares already computed by the shared preset logic, when it made the split. */
  readonly shares?: readonly { member_id: string; amount: number }[];
}

function sortedIds(ids: Iterable<string>): string[] {
  return [...new Set(ids)].sort(compareMemberIds);
}

function equalSplit(memberIds: readonly string[]): Split {
  return {
    method: 'equal',
    inputs: { participants: memberIds.map((id) => ({ member_id: asMemberId(id) })) },
  };
}

function weightSplit(rows: readonly { member_id: string; weight: number }[]): Split {
  return {
    method: 'weight',
    inputs: {
      participants: rows.map((r) => ({
        member_id: asMemberId(r.member_id),
        thousandths: r.weight,
      })),
    },
  };
}

/** Base weight of each template row (section 6.4): 1 for equal, else the percent or weight. */
function baseWeights(split: Split): { member_id: string; weight: number }[] | null {
  switch (split.method) {
    case 'equal':
      return split.inputs.participants.map((p) => ({ member_id: p.member_id, weight: 1 }));
    case 'percent':
      return split.inputs.participants.map((p) => ({
        member_id: p.member_id,
        weight: p.basis_points,
      }));
    case 'weight':
      return split.inputs.participants.map((p) => ({
        member_id: p.member_id,
        weight: p.thousandths,
      }));
    case 'exact':
    case 'item':
      return null;
  }
}

function noActiveMembers(date: string): RecurrenceError {
  return new RecurrenceError('NO_ACTIVE_MEMBERS', `no member is active on ${date}`);
}

/**
 * Sections 6.2 and 6.3 for a percent or weight template without pro-rata. It calls the shared
 * preset logic (`applyPresetSplit`), so a recurring run and a manual expense with the same
 * preset and roster get the same split and the same shares. Percent stays percent.
 */
function resolveWeighted(
  template: PresetSplit,
  amount: number,
  currency: string,
  active: ReadonlySet<string>,
  date: string,
): ResolvedSplit {
  const result = applyPresetSplit(template, amount, currency, active);
  if (!result.ok) {
    if (result.error.code === 'NO_ACTIVE_MEMBERS') throw noActiveMembers(date);
    throw invalid(`${result.error.code}: ${result.error.message}`);
  }
  const dropped = sortedIds(
    result.warnings.flatMap((w) =>
      w.code === 'MEMBER_DROPPED' && w.memberId !== null ? [w.memberId] : [],
    ),
  );
  const fallbackEqual = result.warnings.some((w) => w.code === 'FALLBACK_EQUAL');
  return { split: result.split, dropped, fallbackEqual, shares: result.shares };
}

/**
 * Sections 6.2 and 6.3 for a run without pro-rata. All template members active: the template
 * is used unchanged. Percent and weight templates go through the shared preset logic. Equal
 * drops the inactive members. Exact amounts cannot fit fewer members. No usable member left:
 * equal among the active members.
 */
function resolvePlain(
  template: Split,
  amount: number,
  currency: string,
  active: ReadonlySet<string>,
  date: string,
): ResolvedSplit {
  if (template.method === 'percent' || template.method === 'weight') {
    return resolveWeighted(template, amount, currency, active, date);
  }
  const ids = splitMemberIds(template);
  const dropped = sortedIds(ids.filter((id) => !active.has(id)));
  if (dropped.length === 0) return { split: template, dropped, fallbackEqual: false };
  if (template.method === 'equal') {
    const kept = ids.filter((id) => active.has(id));
    if (kept.length > 0) return { split: equalSplit(kept), dropped, fallbackEqual: false };
  }
  const everyone = sortedIds(active);
  if (everyone.length === 0) throw noActiveMembers(date);
  return { split: equalSplit(everyone), dropped, fallbackEqual: true };
}

function gcd(a: number, b: number): number {
  let x = a;
  let y = b;
  while (y !== 0) [x, y] = [y, x % y];
  return x;
}

/**
 * Weight rows as a split that reproduces their allocation. Weights above the schema weight
 * limit are divided by their common divisor; if they are still too large, the allocated
 * shares are stored as an exact split, so the shares still match the split (I18).
 */
function proRataSplit(amount: number, rows: readonly { member_id: string; weight: number }[]) {
  const divisor = rows.reduce((acc, r) => gcd(acc, r.weight), 0);
  const reduced = rows.map((r) => ({ member_id: r.member_id, weight: r.weight / divisor }));
  if (reduced.every((r) => r.weight <= MAX_WEIGHT_THOUSANDTHS)) return weightSplit(reduced);
  const shares = allocate(
    amount,
    reduced.map((r) => r.member_id),
    reduced.map((r) => r.weight),
  );
  const split: Split = {
    method: 'exact',
    inputs: {
      participants: reduced.map((r, i) => ({
        member_id: asMemberId(r.member_id),
        amount: at(shares, i),
      })),
    },
  };
  return split;
}

function assertActiveDays(days: ReadonlyMap<string, number>): void {
  for (const [memberId, value] of days) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RecurrenceError(
        'ROSTER_INVALID',
        `active days ${String(value)} of ${memberId} is not an integer 0 or more`,
      );
    }
  }
}

/**
 * Section 6.4: each base weight is multiplied by the member's active days in the billing
 * period. Members with 0 days get weight 0 and share 0. When every product is 0, all members
 * with active days share by their days (section 6.2 fallback).
 */
function resolveProRata(
  template: Split,
  amount: number,
  days: ReadonlyMap<string, number>,
  date: string,
): ResolvedSplit {
  assertActiveDays(days);
  const rows = baseWeights(template);
  if (rows === null) {
    throw new RecurrenceError(
      'SPLIT_UNSUPPORTED',
      `pro-rata needs an equal, percent or weight split, not ${template.method}`,
    );
  }
  const daysOf = (id: string): number => days.get(id) ?? 0;
  const dropped = sortedIds(rows.filter((r) => daysOf(r.member_id) === 0).map((r) => r.member_id));
  const weighted = rows.map((r) => ({
    member_id: r.member_id,
    weight: r.weight * daysOf(r.member_id),
  }));
  if (weighted.some((r) => r.weight > 0)) {
    return { split: proRataSplit(amount, weighted), dropped, fallbackEqual: false };
  }
  const everyone = sortedIds([...days.keys()].filter((id) => daysOf(id) > 0));
  if (everyone.length === 0) throw noActiveMembers(date);
  const fallback = everyone.map((id) => ({ member_id: id, weight: daysOf(id) }));
  return { split: proRataSplit(amount, fallback), dropped, fallbackEqual: true };
}

function templateOf(input: OccurrenceExpenseInput): Split {
  const { bill } = input;
  if (bill.split !== null) return bill.split;
  if (input.preset === undefined || input.preset === null) {
    throw new RecurrenceError('PRESET_MISSING', `the split of preset ${bill.preset_id} is missing`);
  }
  return input.preset;
}

function invalid(message: string): RecurrenceError {
  return new RecurrenceError('EXPENSE_INVALID', message);
}

/** The bill's split for the run date: by active days when pro-rata, else by the roster. */
function resolveRunSplit(
  input: OccurrenceExpenseInput,
  template: ReturnType<typeof templateOf>,
): ResolvedSplit {
  const { bill, occurrenceDate: date } = input;
  if (!bill.pro_rata) {
    return resolvePlain(
      template,
      bill.amount,
      bill.currency,
      new Set(input.roster.activeMemberIds),
      date,
    );
  }
  const days = input.roster.activeDays;
  if (days === undefined) {
    throw new RecurrenceError('ROSTER_INVALID', 'a pro-rata bill needs active days');
  }
  return resolveProRata(template, bill.amount, days, date);
}

/** The shares of a resolved split; a split the shares engine refuses is `EXPENSE_INVALID`. */
function runShares(resolved: ResolvedSplit, amount: number): NonNullable<ResolvedSplit['shares']> {
  if (resolved.shares !== undefined) return resolved.shares;
  try {
    return computeShares(amount, resolved.split, { memberIds: splitMemberIds(resolved.split) });
  } catch (error) {
    if (error instanceof SplitError) throw invalid(error.message);
    throw error;
  }
}

/** The rate of the run, and its rate date (null for a manual or same-currency rate). */
function runRate(
  input: OccurrenceExpenseInput,
  foreign: boolean,
): { rate: Pick<LockedRate, 'rate' | 'source' | 'rateDate'>; rateDate: string | null } {
  const rate: Pick<LockedRate, 'rate' | 'source' | 'rateDate'> =
    foreign && input.rate
      ? input.rate
      : { rate: SAME_CURRENCY_RATE, source: 'provider', rateDate: null };
  // A manual rate has no rate date (section 4.1). A provider rate is from the run date or an
  // earlier day within the look-back window (D12).
  const rateDate = rate.source === 'manual' ? null : rate.rateDate;
  const date = input.occurrenceDate;
  if (rateDate !== null && rate.source === 'provider' && !rateDateInWindow(rateDate, date)) {
    throw invalid(`rate date ${rateDate} is not in the look-back window of ${date}`);
  }
  return { rate, rateDate };
}

/** Converts the payer and share lines once; a conversion error is `EXPENSE_INVALID`. */
function convertRun(
  input: OccurrenceExpenseInput,
  rate: string,
  shares: NonNullable<ResolvedSplit['shares']>,
): ReturnType<typeof convertExpenseLines> {
  const { bill } = input;
  try {
    return convertExpenseLines({
      amount: bill.amount,
      currency: bill.currency,
      baseCurrency: input.baseCurrency,
      rate,
      payers: [{ member_id: bill.payer_member_id, amount: bill.amount }],
      shares: shares.map((s) => ({ member_id: s.member_id, amount: s.amount })),
    });
  } catch (error) {
    if (error instanceof FxError || error instanceof MoneyError) throw invalid(error.message);
    throw error;
  }
}

/**
 * Builds the `expense.created` payload for one run of a recurring bill (D18, sections 6 and 8).
 * - Expense date and occurrence date are the run date; `recurring_bill_id` is the bill ID.
 * - The payer pays the full amount. Participants follow the roster of the run date (D15,
 *   F05-A5), or the active days of its billing period when `pro_rata` is set (section 6.4).
 * - Without pro-rata, percent and weight splits (a preset or the bill's own) use the shared
 *   preset rule `applyPresetSplit` (section 6.3), so shares equal those of a manual expense.
 * - Same currency: rate 1, no rate date, and base amounts equal amounts (I12). A foreign
 *   currency bill uses `input.rate` (section 4.3: total converted once, lines allocated) and
 *   stores its `rateDate` as `rate_date`; without a rate, it throws
 *   `CURRENCY_CONVERSION_UNSUPPORTED`. A provider rate date after the run date or before the
 *   look-back window is `EXPENSE_INVALID`.
 * The result passes the schema and `validateExpenseInvariants`. Throws `RecurrenceError`:
 * `NOT_AN_OCCURRENCE`, `PRESET_MISSING`, `ROSTER_INVALID`, `NO_ACTIVE_MEMBERS`,
 * `SPLIT_UNSUPPORTED` (item splits, and exact splits with pro-rata), `EXPENSE_INVALID`.
 */
export function buildOccurrenceExpense(given: OccurrenceExpenseInput): OccurrenceExpense {
  const date = given.occurrenceDate;
  if (!isOccurrence(given.bill, date)) {
    throw new RecurrenceError('NOT_AN_OCCURRENCE', `${date} is not a run date of the bill`);
  }
  const estimate = given.bill.varies === true;
  const input = { ...given, bill: runTerms(given.bill, date, given.recentAmounts) };
  const { bill } = input;
  const foreign = bill.currency !== input.baseCurrency;
  if (foreign && (input.rate === undefined || input.rate === null)) {
    throw new RecurrenceError(
      'CURRENCY_CONVERSION_UNSUPPORTED',
      `bill currency ${bill.currency} differs from base currency ${input.baseCurrency} and no rate is given`,
    );
  }
  const template = templateOf(input);
  if (template.method === 'item') {
    throw new RecurrenceError('SPLIT_UNSUPPORTED', 'a recurring bill cannot use an item split');
  }
  const resolved = resolveRunSplit(input, template);
  const shares = runShares(resolved, bill.amount);
  const { rate, rateDate } = runRate(input, foreign);
  const converted = convertRun(input, rate.rate, shares);
  const candidate = {
    title: bill.title,
    expense_date: date,
    category_id: bill.category_id,
    amount: bill.amount,
    currency: bill.currency,
    rate: rate.rate,
    rate_source: rate.source,
    ...(rateDate === null ? {} : { rate_date: rateDate }),
    base_amount: converted.base_amount,
    payers: converted.payers,
    split: resolved.split,
    shares: converted.shares,
    items: [],
    preset_id: bill.preset_id,
    recurring_bill_id: input.billId,
    occurrence_date: date,
    note: null,
    ...(estimate ? { estimate: true as const } : {}),
  };
  const parsed = ExpenseCreatedPayload.safeParse(candidate);
  if (!parsed.success) throw invalid(parsed.error.message);
  const violations = validateExpenseInvariants(parsed.data, { baseCurrency: input.baseCurrency });
  const first = violations[0];
  if (first !== undefined) throw invalid(`${first.invariant}: ${first.message}`);
  return {
    payload: parsed.data,
    droppedMemberIds: resolved.dropped,
    fallbackEqual: resolved.fallbackEqual,
  };
}

/** Runs of a varying bill that make its estimate: the latest real amounts, at most this many. */
export const ESTIMATE_RUNS = 3;

/**
 * The amount, payer and split in force on `date` (16 Dec "Steps"): the last step that starts on
 * or before it, else the bill's own. Steps and the anchor date are ISO dates, so text order is
 * date order.
 */
export function termsOn(bill: RecurringCreatedPayload, date: string): RecurringCreatedPayload {
  const step = (bill.steps ?? []).filter((s) => s.from <= date).at(-1);
  if (step === undefined) return bill;
  const { amount, payer_member_id, preset_id, split } = step;
  return { ...bill, amount, payer_member_id, preset_id, split };
}

/**
 * The estimate of a varying bill (16 Dec "Varies"): the average of up to `ESTIMATE_RUNS` recent
 * real amounts, rounded to a whole minor unit, or `fallback` when there are none.
 */
export function estimateOf(recent: readonly number[], fallback: number): number {
  const used = recent.slice(0, ESTIMATE_RUNS).filter((a) => a > 0);
  if (used.length === 0) return fallback;
  return Math.round(used.reduce((sum, a) => sum + a, 0) / used.length);
}

/**
 * The bill as one run uses it: the terms of the run date, and for a varying bill the estimate
 * as its amount. An exact split is scaled to the estimate with the largest remainder rule, so
 * each member keeps their part of the bill (D10).
 */
function runTerms(
  bill: RecurringCreatedPayload,
  date: string,
  recent: readonly number[] = [],
): RecurringCreatedPayload {
  const terms = termsOn(bill, date);
  if (bill.varies !== true) return terms;
  const amount = bill.estimate_from === 'amount' ? terms.amount : estimateOf(recent, terms.amount);
  if (amount === terms.amount || terms.split?.method !== 'exact') return { ...terms, amount };
  const rows = terms.split.inputs.participants;
  const ids = rows.map((r) => r.member_id);
  const parts = allocate(
    amount,
    ids,
    rows.map((r) => r.amount),
  );
  const participants = rows.map((r, i) => ({ member_id: r.member_id, amount: parts[i] ?? 0 }));
  return { ...terms, amount, split: { method: 'exact', inputs: { participants } } };
}

/**
 * Real amounts of a bill's runs before `date`, newest first: runs that are not deleted and not
 * an estimate themselves. The input of `estimateOf` for the next run.
 */
export function recentRunAmounts(state: ProjectionState, billId: string, date: string): number[] {
  return Object.values(state.expenses)
    .filter(
      (e) =>
        !e.deleted &&
        e.data.recurring_bill_id === billId &&
        (e.data.occurrence_date ?? '') < date &&
        e.data.estimate !== true,
    )
    .sort((a, b) => (b.data.occurrence_date ?? '').localeCompare(a.data.occurrence_date ?? ''))
    .slice(0, ESTIMATE_RUNS)
    .map((e) => e.data.amount);
}
