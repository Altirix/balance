import { formatMoney, money } from '@balance/core';

/** Plain decimal of minor units by currency exponent, with no float and no grouping: `-12.50`. */
export function plainDecimal(minor: number, currency: string): string {
  return formatMoney(money(minor, currency));
}
