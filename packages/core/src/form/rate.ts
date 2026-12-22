import { parseScaled } from './amount';

/** Percent with 4 decimals, as `TaxRatePercent` allows. */
const RATE_DECIMALS = 4;
const RATE_MAX = 100 * 10 ** RATE_DECIMALS;

/**
 * "23" on 690 gives 159. With `included` the base already holds the tax: "20" on 1200 gives 200.
 * Null when the rate is not valid.
 */
export function amountAtRate(base: number, rate: string, included = false): number | null {
  const scaled = parseScaled(rate, RATE_DECIMALS, RATE_MAX);
  if (scaled === null) return null;
  const whole = 100 * 10 ** RATE_DECIMALS;
  return Math.round((base * scaled) / (included ? whole + scaled : whole));
}

/** The rate an amount is of a base, to at most 2 decimals ("23", "5.5"); null on no base. */
export function rateOf(base: number, amount: number, included = false): string | null {
  // With the tax in the prices, the rate is on the part without it: 200 in 1200 is 20%.
  const net = included ? base - amount : base;
  if (net <= 0 || amount < 0) return null;
  const hundredths = Math.round((amount * 10000) / net);
  if (hundredths > 10000) return null;
  return (hundredths / 100).toString();
}

/** A typed rate as stored ("23", "5.5"), or null when it is not a valid rate. */
export function cleanRate(text: string): string | null {
  const scaled = parseScaled(text, RATE_DECIMALS, RATE_MAX);
  return scaled === null ? null : (scaled / 10 ** RATE_DECIMALS).toString();
}
