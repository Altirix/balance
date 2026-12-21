import { MAX_MINOR_AMOUNT } from '@balance/schema';
import { currencyExponent, divRound, formatDecimal } from '../money/index';

/** The marks of a sum typed in an amount field, as `readSum` takes them. */
export const SUM_MARKS = ['+', '−', '×', '÷'] as const;

const NUMBER = String.raw`(?:\d+\.?\d*|\.\d+)`;
const SUM = new RegExp(`^-?${NUMBER}(?:[+−×÷]${NUMBER})*$`);
/** Longer text is a paste, not a sum. */
const MAX_SUM_LENGTH = 100;

type Fraction = readonly [num: bigint, den: bigint];

function fractionOf(text: string): Fraction {
  const [whole = '', part = ''] = text.split('.');
  return [BigInt(whole + part), 10n ** BigInt(part.length)];
}

/** One term, such as "3×4.50÷2"; null when it divides by zero. */
function termOf(text: string): Fraction | null {
  let [num, den]: Fraction = [1n, 1n];
  for (const [, mark, number = ''] of text.matchAll(/([×÷]?)([\d.]+)/g)) {
    const [n, d] = fractionOf(number);
    if (mark === '÷' && n === 0n) return null;
    [num, den] = mark === '÷' ? [num * d, den * n] : [num * n, den * d];
  }
  return [num, den];
}

/**
 * The total of a sum typed as an amount ("12.50+8" is "20.50"), as plain decimal text, × and ÷
 * before + and −. A mark at the end waits for its number and is left out. What × and ÷ leave past
 * the currency's digits rounds half away from zero. Null for text that has no total: not a sum, a
 * division by zero, a number added with too many digits, or a total past the money limit.
 */
export function readSum(text: string, currency: string): string | null {
  const sum = text.replace(/[+−×÷]$/, '');
  if (sum.length > MAX_SUM_LENGTH || !SUM.test(sum)) return null;
  const exponent = currencyExponent(currency);
  const scale = 10n ** BigInt(exponent);
  let [num, den]: Fraction = [0n, 1n];
  for (const [, sign, term = ''] of sum.matchAll(/([-+−]?)([^-+−]+)/g)) {
    const value = termOf(term);
    if (value === null) return null;
    const [n, d] = value;
    if (!/[×÷]/.test(term) && (n * scale) % d !== 0n) return null;
    [num, den] = [num * d + (sign === '' || sign === '+' ? n : -n) * den, den * d];
  }
  const minor = Number(divRound(num * scale, den, 'halfAwayFromZero'));
  return Math.abs(minor) > MAX_MINOR_AMOUNT ? null : formatDecimal(minor, exponent);
}
