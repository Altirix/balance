import { assertCurrencyCode, type CurrencyCode } from './currency';
import { MoneyError } from './errors';
import { MONEY_MAX_ABS } from './limits';

/** An amount in integer minor units of one ISO 4217 currency (D09). */
export interface Money {
  readonly amount: number;
  readonly currency: CurrencyCode;
}

/** Throws `MONEY_NOT_INTEGER` or `MONEY_OUT_OF_RANGE` if `amount` is not a valid minor-unit amount. */
export function assertAmount(amount: number): void {
  if (!Number.isSafeInteger(amount)) {
    throw new MoneyError('MONEY_NOT_INTEGER', `amount ${String(amount)} is not a safe integer`);
  }
  if (Math.abs(amount) > MONEY_MAX_ABS) {
    throw new MoneyError('MONEY_OUT_OF_RANGE', `amount ${String(amount)} exceeds ${MONEY_MAX_ABS}`);
  }
}

/** Throws a MoneyError if `value` is not a valid Money (amount and currency). */
export function assertMoney(value: Money): void {
  assertAmount(value.amount);
  assertCurrencyCode(value.currency);
}

/** Creates a validated, frozen Money. Negative zero becomes 0. */
export function money(amount: number, currency: string): Money {
  assertAmount(amount);
  assertCurrencyCode(currency);
  return Object.freeze({ amount: amount === 0 ? 0 : amount, currency });
}

/** Creates a Money from a bigint amount. Range is checked before conversion, so no precision is lost. */
export function moneyFromBigInt(amount: bigint, currency: string): Money {
  const max = BigInt(MONEY_MAX_ABS);
  if (amount > max || amount < -max) {
    throw new MoneyError('MONEY_OUT_OF_RANGE', `amount ${amount} exceeds ${MONEY_MAX_ABS}`);
  }
  return money(Number(amount), currency);
}

/** Returns a zero amount in `currency`. */
export function zero(currency: string): Money {
  return money(0, currency);
}

function assertSameCurrency(a: Money, b: Money): void {
  assertMoney(a);
  assertMoney(b);
  if (a.currency !== b.currency) {
    throw new MoneyError('CURRENCY_MISMATCH', `${a.currency} and ${b.currency} differ`);
  }
}

/** Returns a + b. Throws `CURRENCY_MISMATCH` for different currencies. */
export function add(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amount + b.amount, a.currency);
}

/** Returns a - b. Throws `CURRENCY_MISMATCH` for different currencies. */
export function subtract(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amount - b.amount, a.currency);
}

/** Returns -a. Never returns negative zero. */
export function negate(a: Money): Money {
  // Stryker disable next-line all: money() below checks the same amount and currency again.
  assertMoney(a);
  return money(0 - a.amount, a.currency);
}

/** Returns -1, 0 or 1 as a is less than, equal to, or greater than b. Throws `CURRENCY_MISMATCH`. */
export function compare(a: Money, b: Money): -1 | 0 | 1 {
  assertSameCurrency(a, b);
  if (a.amount < b.amount) return -1;
  if (a.amount > b.amount) return 1;
  return 0;
}

/** Returns true if a and b have the same currency and amount. Never throws on mismatch. */
export function equals(a: Money, b: Money): boolean {
  return a.currency === b.currency && a.amount === b.amount;
}

/** Returns true if the amount is 0. */
export function isZero(a: Money): boolean {
  assertMoney(a);
  return a.amount === 0;
}

/**
 * Returns the sum of `items` in `currency`. An empty list gives 0.
 * Every item must have `currency`. Intermediate sums use bigint; only the result is range-checked.
 */
export function sum(items: readonly Money[], currency: string): Money {
  // Stryker disable next-line all: moneyFromBigInt() at the end checks the currency again.
  assertCurrencyCode(currency);
  let total = 0n;
  for (const item of items) {
    assertMoney(item);
    if (item.currency !== currency) {
      throw new MoneyError('CURRENCY_MISMATCH', `${item.currency} in a ${currency} sum`);
    }
    total += BigInt(item.amount);
  }
  return moneyFromBigInt(total, currency);
}
