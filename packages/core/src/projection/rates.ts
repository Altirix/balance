import type {
  ClientEvent,
  ExpenseRateConfirmedPayload,
  MemberId,
  SettlementRateConfirmedPayload,
} from '@balance/schema';
import {
  convertExpenseLines,
  convertMinor,
  FxError,
  lockRate,
  rateIsFinal,
  ratesEqual,
  type RateTable,
} from '../fx';
import { MoneyError } from '../money/errors';
import { confirmationApplies } from './apply';
import {
  CONFIRMED_RATE_SOURCE,
  getRecord,
  REPLACEABLE_RATE_SOURCE,
  type ExpenseRecord,
  type ProjectionState,
  type RecordMap,
  type SettlementRecord,
} from './state';

/** Body of an `expense.rate_confirmed` to send. The caller adds the envelope. */
export interface ExpenseRateConfirmationBody {
  readonly type: 'expense.rate_confirmed';
  readonly entity_type: 'expense';
  readonly entity_id: string;
  /** Current version of the expense. The event never conflicts (D13). */
  readonly base_version: number;
  readonly payload: ExpenseRateConfirmedPayload;
}

export interface SettlementRateConfirmationBody {
  readonly type: 'settlement.rate_confirmed';
  readonly entity_type: 'settlement';
  readonly entity_id: string;
  readonly base_version: number;
  readonly payload: SettlementRateConfirmedPayload;
}

export type RateConfirmationBody = ExpenseRateConfirmationBody | SettlementRateConfirmationBody;

export interface RateConfirmationOptions {
  /** Days `lockRate` looks back (default `FX_LOOKBACK_DAYS`). */
  readonly lookBackDays?: number;
}

/** Errors that mean "this record cannot convert with this rate": skip it. */
function isConversionError(error: unknown): boolean {
  return error instanceof FxError || error instanceof MoneyError;
}

/**
 * The final provider rate for a date, or null while there is none: no published rate in the
 * look-back window, the date may still get its own rate (`rateIsFinal`), or a bad table value.
 */
function finalRate(
  table: RateTable,
  date: string,
  from: string,
  to: string,
  options: RateConfirmationOptions = {},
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

/** Exact decimal equality ("0.86" equals "0.8600"); false for a rate that does not parse. */
function sameRate(a: string, b: string): boolean {
  try {
    return ratesEqual(a, b);
  } catch (error) {
    if (error instanceof FxError) return false;
    throw error;
  }
}

function plan(
  record: ExpenseRecord | SettlementRecord,
  table: RateTable,
  baseCurrency: string,
  options: RateConfirmationOptions,
): RateConfirmationBody | null {
  const { data, id: entity_id, version: base_version } = record;
  const found = finalRate(table, entityDate(data), data.currency, baseCurrency, options);
  if (found === null) return null;
  const rate = sameRate(data.rate, found.rate) ? data.rate : found.rate;
  const rated = { rate, ...(found.rateDate === null ? {} : { rate_date: found.rateDate }) };
  try {
    if ('expense_date' in data) {
      const { currency, amount, payers, shares } = data;
      const converted = convertExpenseLines({
        amount,
        currency,
        baseCurrency,
        rate,
        payers,
        shares,
      });
      // `convertExpenseLines` keeps the input order, so line i belongs to the stored line i.
      const bases = (
        lines: readonly { member_id: MemberId }[],
        out: readonly { base_amount: number }[],
      ) => lines.map((l, i) => ({ member_id: l.member_id, base_amount: out[i]?.base_amount ?? 0 }));
      const payload = {
        ...rated,
        base_amount: converted.base_amount,
        payers: bases(payers, converted.payers),
        shares: bases(shares, converted.shares),
      };
      return {
        type: 'expense.rate_confirmed',
        entity_type: 'expense',
        entity_id,
        base_version,
        payload,
      };
    }
    const base = convertMinor(data.amount, rate, data.currency, baseCurrency);
    // A settlement keeps a positive base amount (I08).
    if (base <= 0) return null;
    const payload = { ...rated, base_amount: base };
    return {
      type: 'settlement.rate_confirmed',
      entity_type: 'settlement',
      entity_id,
      base_version,
      payload,
    };
  } catch (error) {
    if (isConversionError(error)) return null;
    throw error;
  }
}

/** Records that are not deleted and have a provisional rate, sorted by ID. */
function provisional<T extends ExpenseRecord | SettlementRecord>(records: RecordMap<T>): T[] {
  return Object.values(records)
    .filter((r) => !r.deleted && r.data.rate_source === REPLACEABLE_RATE_SOURCE)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Plans the rate confirmations of a group (D13, 04 Algorithms section 4.5): for each live record
 * with a provisional rate whose date has a final provider rate (D11, D12), the new rate, rate
 * date and base values. An equal rate keeps the stored text, so only the source changes. Run it
 * on the state with pending events, so a queued confirmation is not planned again. Expenses
 * first, then settlements, each by ID; a record that cannot convert is skipped.
 */
export function planRateConfirmations(
  state: ProjectionState,
  table: RateTable,
  options: RateConfirmationOptions = {},
): RateConfirmationBody[] {
  const baseCurrency = state.group?.data.base_currency;
  if (baseCurrency === undefined) return [];
  return [...provisional(state.expenses), ...provisional(state.settlements)]
    .map((record) => plan(record, table, baseCurrency, options))
    .filter((body) => body !== null);
}

export function countProvisionalRates(state: ProjectionState): number {
  return provisional(state.expenses).length + provisional(state.settlements).length;
}

/** A claim that a rate is the provider rate, which the server checks (M3 security review, S3). */
export interface ProviderRateClaim {
  /** The expense date or the settled date (D11). */
  readonly date: string;
  readonly from: string;
  /** Base currency of the group. */
  readonly to: string;
  readonly rate: string;
  /** The published day the event names, or null for events from before rate dates. */
  readonly rateDate: string | null;
}

/**
 * `RATE_MISMATCH`: the table's final rate for the date is another rate, or another published
 * day. `RATE_UNAVAILABLE`: the table has no final rate for the date.
 */
export type ProviderRateVerdict = 'ok' | 'RATE_MISMATCH' | 'RATE_UNAVAILABLE';

type RateFields = {
  readonly currency: string;
  readonly rate: string;
  readonly rate_source?: string | undefined;
  readonly rate_date?: string | undefined;
};

function claimOf(fields: RateFields, date: string, base: string): ProviderRateClaim | null {
  if (fields.rate_source !== CONFIRMED_RATE_SOURCE || fields.currency === base) return null;
  return {
    date,
    from: fields.currency,
    to: base,
    rate: fields.rate,
    rateDate: fields.rate_date ?? null,
  };
}

function entityDate(data: { expense_date: string } | { settled_date: string }): string {
  return 'expense_date' in data ? data.expense_date : data.settled_date;
}

function keepsRate(prev: RateFields, prevDate: string, next: RateFields, nextDate: string) {
  return (
    prev.currency === next.currency &&
    prevDate === nextDate &&
    prev.rate === next.rate &&
    prev.rate_source === next.rate_source &&
    prev.rate_date === next.rate_date
  );
}

/**
 * The provider rate claim of a client event on the state just before it, or null: a create
 * with `rate_source: provider` in another currency than the base; an update of one, unless it
 * keeps the currency, the date and every rate field; a rate confirmation that applies
 * (`confirmationApplies`), in another currency. A stale confirmation claims nothing.
 */
export function providerRateClaim(
  state: ProjectionState,
  event: ClientEvent,
): ProviderRateClaim | null {
  const base = state.group?.data.base_currency;
  if (base === undefined) return null;
  switch (event.type) {
    case 'expense.created':
    case 'settlement.created':
      return claimOf(event.payload, entityDate(event.payload), base);
    case 'expense.updated':
    case 'settlement.updated': {
      const prev = getRecord(state, event.entity_type, event.entity_id);
      const next = event.payload;
      const nextDate = entityDate(next);
      if (prev !== undefined && keepsRate(prev.data, entityDate(prev.data), next, nextDate)) {
        return null;
      }
      return claimOf(next, nextDate, base);
    }
    case 'expense.rate_confirmed':
    case 'settlement.rate_confirmed': {
      const prev = getRecord(state, event.entity_type, event.entity_id);
      if (prev === undefined || !confirmationApplies(prev, event)) return null;
      const fields = { ...event.payload, currency: prev.data.currency };
      return claimOf(
        { ...fields, rate_source: CONFIRMED_RATE_SOURCE },
        entityDate(prev.data),
        base,
      );
    }
    default:
      return null;
  }
}

/**
 * Checks a claim against a rate table with the rule the device uses to pick a provider rate
 * (`lockRate`, then `rateIsFinal`, D12, D13). The table must hold the days from
 * `date - FX_LOOKBACK_DAYS` to the first day on or after `date` that publishes both currencies.
 */
export function checkProviderRate(claim: ProviderRateClaim, table: RateTable): ProviderRateVerdict {
  const found = finalRate(table, claim.date, claim.from, claim.to);
  if (found === null) return 'RATE_UNAVAILABLE';
  if (!sameRate(claim.rate, found.rate)) return 'RATE_MISMATCH';
  if (claim.rateDate !== null && claim.rateDate !== found.rateDate) return 'RATE_MISMATCH';
  return 'ok';
}
