import type {
  ExpenseRateConfirmedPayload,
  MemberId,
  SettlementRateConfirmedPayload,
} from '@balance/schema';
import { convertMinor } from '../fx/convert';
import { FxError } from '../fx/errors';
import { convertExpenseLines } from '../fx/lines';
import { lockRate, rateIsFinal, type RateTable } from '../fx/lock';
import { ratesEqual } from '../fx/rate';
import { MoneyError } from '../money/errors';
import { REPLACEABLE_RATE_SOURCE } from './constants';
import type { ExpenseRecord, ProjectionState, SettlementRecord } from './state';

/** Body of an `expense.rate_confirmed` to send. The caller adds the envelope (ID, author). */
export interface ExpenseRateConfirmationBody {
  readonly type: 'expense.rate_confirmed';
  readonly entity_type: 'expense';
  readonly entity_id: string;
  /** Current version of the expense in the given state. The event never conflicts (D13). */
  readonly base_version: number;
  readonly payload: ExpenseRateConfirmedPayload;
}

/** Body of a `settlement.rate_confirmed` to send. The caller adds the envelope (ID, author). */
export interface SettlementRateConfirmationBody {
  readonly type: 'settlement.rate_confirmed';
  readonly entity_type: 'settlement';
  readonly entity_id: string;
  readonly base_version: number;
  readonly payload: SettlementRateConfirmedPayload;
}

/** One planned rate confirmation. */
export type RateConfirmationBody = ExpenseRateConfirmationBody | SettlementRateConfirmationBody;

/** Options of `planRateConfirmations`. */
export interface RateConfirmationOptions {
  /** Days `lockRate` looks back (default `FX_LOOKBACK_DAYS`). */
  readonly lookBackDays?: number;
}

/** True for errors that mean "this record cannot convert with this rate": skip it. */
function isConversionError(error: unknown): boolean {
  return error instanceof FxError || error instanceof MoneyError;
}

/**
 * The final provider rate for a record, or null while there is none: no published rate in the
 * look-back window, or the expense date may still get its own rate (`rateIsFinal`).
 */
function finalRate(
  table: RateTable,
  date: string,
  from: string,
  to: string,
  options: RateConfirmationOptions,
): { rate: string; rateDate: string | null } | null {
  try {
    const lock = lockRate({
      table,
      expenseDate: date,
      from,
      to,
      ...(options.lookBackDays === undefined ? {} : { lookBackDays: options.lookBackDays }),
    });
    if (lock.status !== 'locked' || !rateIsFinal(table, date, from, to)) return null;
    return { rate: lock.rate, rateDate: lock.rateDate };
  } catch (error) {
    if (isConversionError(error)) return null;
    throw error;
  }
}

/** Keeps the stored rate text when the value is the same ("0.86" and "0.8600", section 4.5). */
function keptRate(stored: string, locked: string): string {
  try {
    return ratesEqual(stored, locked) ? stored : locked;
  } catch (error) {
    if (error instanceof FxError) return locked;
    throw error;
  }
}

function planExpense(
  record: ExpenseRecord,
  table: RateTable,
  baseCurrency: string,
  options: RateConfirmationOptions,
): ExpenseRateConfirmationBody | null {
  const data = record.data;
  const found = finalRate(table, data.expense_date, data.currency, baseCurrency, options);
  if (found === null) return null;
  const rate = keptRate(data.rate, found.rate);
  let converted;
  try {
    converted = convertExpenseLines({
      amount: data.amount,
      currency: data.currency,
      baseCurrency,
      rate,
      payers: data.payers,
      shares: data.shares,
    });
  } catch (error) {
    if (isConversionError(error)) return null;
    throw error;
  }
  // `convertExpenseLines` keeps the input order, so line i belongs to the stored line i.
  const bases = (
    lines: readonly { member_id: MemberId }[],
    out: readonly { base_amount: number }[],
  ) => lines.map((l, i) => ({ member_id: l.member_id, base_amount: out[i]?.base_amount ?? 0 }));
  return {
    type: 'expense.rate_confirmed',
    entity_type: 'expense',
    entity_id: record.id,
    base_version: record.version,
    payload: {
      rate,
      ...(found.rateDate === null ? {} : { rate_date: found.rateDate }),
      base_amount: converted.base_amount,
      payers: bases(data.payers, converted.payers),
      shares: bases(data.shares, converted.shares),
    },
  };
}

function planSettlement(
  record: SettlementRecord,
  table: RateTable,
  baseCurrency: string,
  options: RateConfirmationOptions,
): SettlementRateConfirmationBody | null {
  const data = record.data;
  const found = finalRate(table, data.settled_date, data.currency, baseCurrency, options);
  if (found === null) return null;
  const rate = keptRate(data.rate, found.rate);
  let base: number;
  try {
    base = convertMinor(data.amount, rate, data.currency, baseCurrency);
  } catch (error) {
    if (isConversionError(error)) return null;
    throw error;
  }
  // A settlement keeps a positive base amount (I08); a rate that rounds it to 0 cannot apply.
  if (base <= 0) return null;
  return {
    type: 'settlement.rate_confirmed',
    entity_type: 'settlement',
    entity_id: record.id,
    base_version: record.version,
    payload: {
      rate,
      ...(found.rateDate === null ? {} : { rate_date: found.rateDate }),
      base_amount: base,
    },
  };
}

function byId<T extends { readonly id: string }>(a: T, b: T): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Plans the rate confirmations of a group (D13, 04 Algorithms section 4.5). For each expense
 * and settlement that is not deleted and has rate source `provisional`, it locks the provider
 * rate of its date in `table` (D11, D12) and builds the confirmation:
 * - no confirmation while the provider has no final rate for that date (`rateIsFinal`), or the
 *   record cannot convert;
 * - a new rate gives the new rate, rate date, base amount, and base lines (`convertExpenseLines`;
 *   original amounts never change);
 * - an equal rate (`ratesEqual`) keeps the stored rate text, so the base values stay the same and
 *   only the source becomes `provider`.
 * Manual and provider rates are never replaced. Pure and idempotent: once a confirmation applies,
 * the record is `provider` and a second plan on that state has nothing for it. Run it on the
 * state with pending events on top, so a queued confirmation is not planned again. Output is
 * sorted by entity ID: expenses first, then settlements. A record that a bad table value or a
 * conversion error blocks is skipped, never thrown.
 */
export function planRateConfirmations(
  state: ProjectionState,
  table: RateTable,
  options: RateConfirmationOptions = {},
): RateConfirmationBody[] {
  const baseCurrency = state.group?.data.base_currency;
  if (baseCurrency === undefined) return [];
  const out: RateConfirmationBody[] = [];
  const expenses = Object.values(state.expenses)
    .filter((r) => !r.deleted && r.data.rate_source === REPLACEABLE_RATE_SOURCE)
    .sort(byId);
  for (const record of expenses) {
    const body = planExpense(record, table, baseCurrency, options);
    if (body !== null) out.push(body);
  }
  const settlements = Object.values(state.settlements)
    .filter((r) => !r.deleted && r.data.rate_source === REPLACEABLE_RATE_SOURCE)
    .sort(byId);
  for (const record of settlements) {
    const body = planSettlement(record, table, baseCurrency, options);
    if (body !== null) out.push(body);
  }
  return out;
}

/** Counts of provisional records in a state, for a notice or a check. */
export function countProvisionalRates(state: ProjectionState): number {
  let n = 0;
  for (const r of Object.values(state.expenses)) {
    if (!r.deleted && r.data.rate_source === REPLACEABLE_RATE_SOURCE) n += 1;
  }
  for (const r of Object.values(state.settlements)) {
    if (!r.deleted && r.data.rate_source === REPLACEABLE_RATE_SOURCE) n += 1;
  }
  return n;
}
