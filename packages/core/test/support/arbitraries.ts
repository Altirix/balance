import fc from 'fast-check';
import { MONEY_MAX_ABS, currencyCodes, money, type Money } from '../../src/index';

/** A member ID. Any non-empty string is valid; generated ones are short for readable failures. */
export type MemberId = string;

/** One active period. Dates are `YYYY-MM-DD`, both ends inclusive. `leave` null means still active. */
export interface ActivePeriod {
  readonly join: string;
  readonly leave: string | null;
}

/** A member with one or more non-overlapping active periods (section 6.1). */
export interface RosterEntry {
  readonly id: MemberId;
  readonly periods: readonly ActivePeriod[];
}

/** A member with a signed balance in minor units. */
export interface BalanceEntry {
  readonly id: MemberId;
  readonly balance: number;
}

/** A payer line or a share line of an expense. */
export interface Line {
  readonly id: MemberId;
  readonly amount: number;
}

/** An expense-like record in one currency (sections 2.3 and 2.5). Lines have the sign of `total`. */
export interface ExpenseLike {
  readonly total: Money;
  readonly payers: readonly Line[];
  readonly shares: readonly Line[];
}

/** Ids and weights of the same length, for `allocate()`. */
export interface WeightedMembers {
  readonly ids: string[];
  readonly weights: number[];
}

/** Basis points sum for a percent split (1% = 100, section 2.2). */
export const PERCENT_TOTAL_BP = 10_000;

/** Largest weight in thousandths for the weight method (section 2.2). */
export const WEIGHT_MAX = 1_000_000_000;

/** Maximum number of members the property tests use (section 9). */
export const MAX_MEMBERS = 25;

/** First day used for roster dates. */
const EPOCH_MS = Date.UTC(2020, 0, 1);

/** Converts a day offset from 2020-01-01 to a `YYYY-MM-DD` string. */
export function dayToIso(day: number): string {
  return new Date(EPOCH_MS + day * 86_400_000).toISOString().slice(0, 10);
}

/** Currency code. Weighted to GBP, EUR, USD, JPY, KWD so exponents 0, 2 and 3 all appear. */
export const currencyCode: fc.Arbitrary<string> = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom('GBP', 'EUR', 'USD') },
  { weight: 3, arbitrary: fc.constant('JPY') },
  { weight: 3, arbitrary: fc.constant('KWD') },
  { weight: 2, arbitrary: fc.constantFrom(...currencyCodes()) },
);

/** Small amount in minor units, -1000 to 1000. */
export const smallAmount: fc.Arbitrary<number> = fc.integer({ min: -1000, max: 1000 });

/** Amount at a boundary: 0, 1, -1, and the limit and its neighbours. */
export const boundaryAmount: fc.Arbitrary<number> = fc.constantFrom(
  0,
  1,
  -1,
  2,
  -2,
  MONEY_MAX_ABS,
  -MONEY_MAX_ABS,
  MONEY_MAX_ABS - 1,
  -(MONEY_MAX_ABS - 1),
);

/** Amount over the whole documented range, -MONEY_MAX_ABS to MONEY_MAX_ABS. */
export const largeAmount: fc.Arbitrary<number> = fc.integer({
  min: -MONEY_MAX_ABS,
  max: MONEY_MAX_ABS,
});

/** Any valid amount in minor units. Mixes small, boundary and large values, both signs. */
export const amountMinor: fc.Arbitrary<number> = fc.oneof(
  { weight: 4, arbitrary: smallAmount },
  { weight: 2, arbitrary: boundaryAmount },
  { weight: 4, arbitrary: largeAmount },
);

/** Valid amount greater than 0. */
export const positiveAmount: fc.Arbitrary<number> = amountMinor
  .map((a) => Math.abs(a))
  .filter((a) => a > 0);

/** Valid amount less than 0. */
export const negativeAmount: fc.Arbitrary<number> = positiveAmount.map((a) => -a);

/** Valid amount that is not 0 (expense totals, section 2.3). */
export const nonZeroAmount: fc.Arbitrary<number> = fc.oneof(positiveAmount, negativeAmount);

/** A valid Money with a random currency and amount. */
export const moneyArb: fc.Arbitrary<Money> = fc
  .tuple(amountMinor, currencyCode)
  .map(([amount, currency]) => money(amount, currency));

/** A valid Money in a fixed `currency`. */
export function moneyIn(currency: string): fc.Arbitrary<Money> {
  return amountMinor.map((amount) => money(amount, currency));
}

const idUnit = fc.constantFrom(
  ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_'.split(''),
  'é',
  '中',
  '\u{1f600}',
);

/** A short non-empty member ID. Includes non-ASCII and non-BMP characters to test code point order. */
export const memberId: fc.Arbitrary<MemberId> = fc.string({
  unit: idUnit,
  minLength: 1,
  maxLength: 8,
});

/** Unique member IDs in random order. Length is `min` to `max` (default 1 to 25). */
export function memberIds(min = 1, max = MAX_MEMBERS): fc.Arbitrary<MemberId[]> {
  return fc.uniqueArray(memberId, { minLength: min, maxLength: max });
}

/** Returns a random permutation of `items`. */
export function shuffled<T>(items: readonly T[]): fc.Arbitrary<T[]> {
  return fc.shuffledSubarray([...items], { minLength: items.length, maxLength: items.length });
}

/** Unique member IDs, 1 to 25, in a deliberately shuffled order. */
export const shuffledMemberIds: fc.Arbitrary<MemberId[]> = memberIds().chain(shuffled);

/** A single weight: small, thousandths-sized or up to the weight method limit. Zero is common. */
export const weight: fc.Arbitrary<number> = fc.oneof(
  { weight: 2, arbitrary: fc.constant(0) },
  { weight: 3, arbitrary: fc.integer({ min: 0, max: 10 }) },
  { weight: 2, arbitrary: fc.integer({ min: 0, max: 10_000 }) },
  { weight: 2, arbitrary: fc.integer({ min: 0, max: WEIGHT_MAX }) },
);

/** `n` weights, zeros allowed, with sum greater than 0. */
export function weights(n: number): fc.Arbitrary<number[]> {
  return fc
    .array(weight, { minLength: n, maxLength: n })
    .map((ws) => (ws.some((w) => w > 0) ? ws : ws.map((_, i) => (i === 0 ? 1 : 0))));
}

/** Unique member IDs (1 to 25) with matching weights. Ready for `allocate()`. */
export const weightedMembers: fc.Arbitrary<WeightedMembers> = shuffledMemberIds.chain((ids) =>
  weights(ids.length).map((ws) => ({ ids, weights: ws })),
);

/** Splits `total` (>= 0) into `n` non-negative integers that sum to `total`. Uses sorted cut points. */
function splitByCuts(total: number, cuts: readonly number[]): number[] {
  const sorted = [...cuts].sort((a, b) => a - b);
  const parts: number[] = [];
  let previous = 0;
  for (const cut of sorted) {
    parts.push(cut - previous);
    previous = cut;
  }
  parts.push(total - previous);
  return parts;
}

/** `n` non-negative integers that sum to exactly `total` (total >= 0). Zeros are common. */
export function partition(total: number, n: number): fc.Arbitrary<number[]> {
  return fc
    .array(fc.integer({ min: 0, max: total }), { minLength: n - 1, maxLength: n - 1 })
    .map((cuts) => splitByCuts(total, cuts));
}

/** `n` percent values in basis points. Each is 0 to 10000 and the sum is exactly 10000. */
export function percentBasisPoints(n: number): fc.Arbitrary<number[]> {
  return partition(PERCENT_TOTAL_BP, n);
}

/** Unique member IDs (1 to 25) with basis point percents that sum to 10000. */
export const percentSplit: fc.Arbitrary<WeightedMembers> = shuffledMemberIds.chain((ids) =>
  percentBasisPoints(ids.length).map((ws) => ({ ids, weights: ws })),
);

/** One active period. `leave` is null or on or after `join`. Both inclusive. */
export const activePeriod: fc.Arbitrary<ActivePeriod> = fc
  .tuple(
    fc.integer({ min: 0, max: 3650 }),
    fc.option(fc.integer({ min: 0, max: 400 }), { nil: null }),
  )
  .map(([join, length]) => ({
    join: dayToIso(join),
    leave: length === null ? null : dayToIso(join + length),
  }));

/**
 * One to three non-overlapping periods, oldest first. Only the last can be open.
 * A new period starts at least one day after the previous leave date.
 */
export const activePeriods: fc.Arbitrary<ActivePeriod[]> = fc
  .tuple(
    fc.integer({ min: 0, max: 3650 }),
    fc.array(
      fc.record({
        length: fc.integer({ min: 0, max: 400 }),
        gap: fc.integer({ min: 1, max: 400 }),
      }),
      { minLength: 1, maxLength: 3 },
    ),
    fc.boolean(),
  )
  .map(([start, spans, lastOpen]) => {
    const periods: ActivePeriod[] = [];
    let join = start;
    spans.forEach((span, index) => {
      const isLast = index === spans.length - 1;
      const leave = join + span.length;
      periods.push({
        join: dayToIso(join),
        leave: isLast && lastOpen ? null : dayToIso(leave),
      });
      join = leave + span.gap;
    });
    return periods;
  });

/** A roster of 1 to 25 unique members, each with active periods. */
export const roster: fc.Arbitrary<RosterEntry[]> = memberIds().chain((ids) =>
  fc
    .array(activePeriods, { minLength: ids.length, maxLength: ids.length })
    .map((all) => ids.map((id, i) => ({ id, periods: all[i] as ActivePeriod[] }))),
);

/** A calendar date in the same range as roster dates, as `YYYY-MM-DD`. */
export const calendarDate: fc.Arbitrary<string> = fc.integer({ min: 0, max: 4500 }).map(dayToIso);

/** A zero-sum balance vector for exactly `n` members. Each value stays inside the money limit. */
export function balanceVector(n: number): fc.Arbitrary<number[]> {
  const bound = Math.floor(MONEY_MAX_ABS / n);
  const value = fc.oneof(
    { weight: 1, arbitrary: fc.constant(0) },
    { weight: 3, arbitrary: fc.integer({ min: -1000, max: 1000 }) },
    { weight: 2, arbitrary: fc.integer({ min: -bound, max: bound }) },
  );
  return fc.array(value, { minLength: n - 1, maxLength: n - 1 }).map((head) => {
    const total = head.reduce((a, b) => a + b, 0);
    return [...head, total === 0 ? 0 : -total];
  });
}

/** Unique member IDs (1 to 25) with balances that sum to exactly 0. */
export const zeroSumBalances: fc.Arbitrary<BalanceEntry[]> = memberIds().chain((ids) =>
  balanceVector(ids.length).map((vector) =>
    ids.map((id, i) => ({ id, balance: vector[i] as number })),
  ),
);

/**
 * An expense-like record: non-zero total, payer lines and share lines.
 * Both lists sum to the total, have the total's sign (or 0), and use unique members of `ids`.
 * Payers and participants are random subsets, so a payer need not be a participant (section 2.5).
 */
export const expenseLike: fc.Arbitrary<ExpenseLike> = fc
  .tuple(memberIds(), nonZeroAmount, currencyCode)
  .chain(([ids, total, currency]) => {
    const sign = total < 0 ? -1 : 1;
    const abs = Math.abs(total);
    const side = fc
      .shuffledSubarray(ids, { minLength: 1 })
      .chain((subset) =>
        partition(abs, subset.length).map((parts) =>
          subset.map((id, i) => ({ id, amount: sign * (parts[i] as number) || 0 })),
        ),
      );
    return fc.record({
      total: fc.constant(money(total, currency)),
      payers: side,
      shares: side,
    });
  });
