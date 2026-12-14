import type { Decimal, RangeTest } from './parse';

/** An amount by size, in minor units, with the number of decimals of its currency. */
export interface DocAmount {
  minor: number;
  exponent: number;
}

/** What the search looks at in one expense. Built once for each version of the list. */
export interface SearchDoc {
  /** Folded words of the expense, one field per line, so a term never spans two fields. */
  text: string;
  /** The expense date, `YYYY-MM-DD`. */
  date: string;
  /** The total in its currency and in the group currency. Amount limits look at these. */
  totals: readonly DocAmount[];
}

/** Sign of `minor / 10^exponent - value`, exact for every allowed amount. */
function compare(a: DocAmount, value: Decimal): number {
  const scale = Math.max(a.exponent, value.scale);
  const left = a.minor * 10 ** (scale - a.exponent);
  const right = value.units * 10 ** (scale - value.scale);
  if (Number.isSafeInteger(left) && Number.isSafeInteger(right)) return left - right;
  const l = BigInt(a.minor) * 10n ** BigInt(scale - a.exponent);
  const r = BigInt(value.units) * 10n ** BigInt(scale - value.scale);
  return l === r ? 0 : l > r ? 1 : -1;
}

export function inRange(a: DocAmount, r: RangeTest): boolean {
  if (r.min !== null) {
    const c = compare(a, r.min);
    if (c < 0 || (c === 0 && !r.minIncluded)) return false;
  }
  if (r.max !== null) {
    const c = compare(a, r.max);
    if (c > 0 || (c === 0 && !r.maxIncluded)) return false;
  }
  return true;
}
