import type { ExpenseCreatedPayload } from '@balance/schema';
import fc from 'fast-check';
import {
  emptyState,
  formatRate,
  FxError,
  parseRate,
  type DecimalRate,
  type RateTable,
} from '../../src/index';
import { body, GROUP_ID, KIND, LogBuilder, memberPayload, uid } from '../projection/builders';
import { dayToIso } from './arbitraries';
import { buildExpense, type ExpenseSpec } from './group-history';

/** One currency of each minor-unit exponent 0, 2, 3 and 4 (JPY, GBP, KWD, CLF). */
export const EXPONENT_CURRENCIES = ['JPY', 'GBP', 'KWD', 'CLF'] as const;

/** Currency with exponent 0, 2, 3 or 4, so every exponent pair appears. */
export const exponentCurrency: fc.Arbitrary<string> = fc.constantFrom(...EXPONENT_CURRENCIES);

/** A usable rate over the whole allowed range: at most 10 significant digits, 1e-10 to below 1e10. */
export const wideRate: fc.Arbitrary<DecimalRate> = fc
  .tuple(fc.bigInt({ min: 1n, max: 9_999_999_999n }), fc.integer({ min: 0, max: 19 }))
  .map(([mantissa, scale]) => formatRate({ mantissa, scale }))
  .filter((text) => {
    try {
      parseRate(text);
      return true;
    } catch {
      return false;
    }
  })
  .map(parseRate);

/** A plausible published rate, 0.0001 to 99999.9999, as a canonical decimal string. */
export const plausibleRate: fc.Arbitrary<string> = fc
  .tuple(fc.integer({ min: 1, max: 99_999 }), fc.integer({ min: 0, max: 4 }))
  .map(([mantissa, scale]) => formatRate({ mantissa: BigInt(mantissa), scale }));

/** Currencies that a generated provider table may publish, besides the pivot. */
export const TABLE_CURRENCIES = ['GBP', 'JPY', 'KWD', 'CLF', 'USD'] as const;

/** Day offsets (from 2020-01-01) that a generated table and expense dates use. */
export const TABLE_DAYS = 40;

/** `{ day, rates }` rows of a provider table; a currency may be missing on a day. */
const tableRow = fc.record({
  day: fc.integer({ min: 0, max: TABLE_DAYS }),
  rates: fc.record(
    Object.fromEntries(
      TABLE_CURRENCIES.map((c) => [c, fc.option(plausibleRate, { nil: undefined, freq: 4 })]),
    ) as Record<(typeof TABLE_CURRENCIES)[number], fc.Arbitrary<string | undefined>>,
  ),
});

/** Builds a table (pivot EUR) from rows; a later row for the same day wins. */
export function tableOf(
  rows: readonly { day: number; rates: Partial<Record<string, string | undefined>> }[],
): RateTable {
  const days: Record<string, Record<string, string>> = {};
  for (const row of rows) {
    const rates: Record<string, string> = {};
    for (const [currency, rate] of Object.entries(row.rates)) {
      if (rate !== undefined) rates[currency] = rate;
    }
    days[dayToIso(row.day)] = rates;
  }
  return { pivot: 'EUR', days };
}

/** A provider table with up to 25 published days, mixed currencies, gaps like weekends. */
export const rateTable: fc.Arbitrary<RateTable> = fc
  .array(tableRow, { maxLength: 25 })
  .map((rows) => tableOf(rows));

/** Currencies that the lock tests use for the pair, the pivot included. */
export const lockCurrency: fc.Arbitrary<string> = fc.constantFrom('EUR', ...TABLE_CURRENCIES);

/** An expense date inside (and a little after) the generated table days. */
export const expenseDay: fc.Arbitrary<number> = fc.integer({ min: 0, max: TABLE_DAYS + 10 });

/** Runs `fn` and returns undefined when the result is over the money range. */
export function inRange<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch (error) {
    if (error instanceof FxError && error.code === 'CONVERSION_OUT_OF_RANGE') return undefined;
    throw error;
  }
}

export function sum(values: readonly number[]): number {
  return values.reduce((a, b) => a + b, 0);
}

/** A group (given base currency) with six members, active from 2020-01-01 on. */
export function fxGroup(baseCurrency: string): { log: LogBuilder; members: string[] } {
  const log = new LogBuilder(emptyState(GROUP_ID));
  const first = uid(KIND.member, 1);
  log.add(
    GROUP_ID,
    body('group.created', { name: 'FX group', base_currency: baseCurrency, time_zone: 'UTC' }),
  );
  const members: string[] = [];
  for (let n = 1; n <= 6; n++) {
    const id = uid(KIND.member, n);
    members.push(id);
    log.add(id, body('member.added', memberPayload(`M${n}`, '2020-01-01')), { author: first });
  }
  return { log, members };
}

let freshCounter = 700_000;

/** A fresh entity or item ID for generated payloads. */
export function freshId(kind: number): string {
  freshCounter += 1;
  return uid(kind, freshCounter);
}

/**
 * An original-currency expense from a recipe: all five split methods, refunds, several payers.
 * Base values are those of the recipe's whole-number rate and must be recomputed by the caller.
 */
export function originalExpense(state: LogBuilder['state'], spec: ExpenseSpec) {
  return buildExpense(state, spec, freshId).payload as ExpenseCreatedPayload;
}
