import { MAX_MINOR_AMOUNT } from '@balance/schema';
import { assertCurrencyCode, type CurrencyCode } from './currency';
import { MoneyError } from './errors';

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
  if (Math.abs(amount) > MAX_MINOR_AMOUNT) {
    throw new MoneyError(
      'MONEY_OUT_OF_RANGE',
      `amount ${String(amount)} exceeds ${MAX_MINOR_AMOUNT}`,
    );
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
  const max = BigInt(MAX_MINOR_AMOUNT);
  if (amount > max || amount < -max) {
    throw new MoneyError('MONEY_OUT_OF_RANGE', `amount ${amount} exceeds ${MAX_MINOR_AMOUNT}`);
  }
  return money(Number(amount), currency);
}

/** Returns -a, with no negative zero. */
export function negate(a: Money): Money {
  // Stryker disable next-line all: money() below checks the same amount and currency again.
  assertMoney(a);
  return money(0 - a.amount, a.currency);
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
