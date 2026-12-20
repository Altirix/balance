import { convertMinor, formatRate, invertRate, parseRate, roundRate } from '../../fx';
import { currencyExponent } from '../../money/currency';
import { parseDecimalMinor } from '../../money/parse-format';
import type { SettleUpFile, SettleUpRow } from './parse';

/** What the file's own rates give for one import (04 Algorithms section 11.5). */
export interface FileRates {
  /** False when the file's main currency is not the group base currency, or when turned off. */
  readonly usable: boolean;
  /** `inverse` when the file writes units of the row currency for 1 base unit. */
  readonly direction: 'direct' | 'inverse';
  /** Our rate (canonical decimal) for each row line whose file rate can be used. */
  readonly byLine: ReadonlyMap<number, string>;
  readonly invalidLines: readonly number[];
  /** Lines whose converted amount does not fit the chosen rate. */
  readonly convertedDiffers: readonly number[];
}

const MAX_RATE_TEXT = 40;

/**
 * Reads a rate cell exactly and rounds it once to 10 significant digits (section 4.2), since an
 * export may write more digits than a stored rate allows. Null unless a positive plain decimal
 * in the rate range.
 */
export function readFileRate(cell: string): string | null {
  const text = cell.trim();
  if (text.length > MAX_RATE_TEXT || !/^[0-9]+(?:\.[0-9]+)?$/.test(text)) return null;
  const [whole = '', fraction = ''] = text.split('.');
  const digits = BigInt(whole + fraction);
  if (digits === 0n) return null;
  return attempt(() => formatRate(roundRate(digits, 10n ** BigInt(fraction.length))));
}

/** The value of `make`, or null when it throws (a value past the money or rate limits). */
function attempt<T>(make: () => T): T | null {
  try {
    return make();
  } catch {
    return null;
  }
}

/** Converted amount of a row in base minor units, by size; null when missing or not readable. */
function convertedOf(row: SettleUpRow, base: string): number | null {
  if (row.convertedAmount === null) return null;
  const result = parseDecimalMinor(row.convertedAmount, currencyExponent(base));
  return result.ok ? Math.abs(result.value) : null;
}

/** Converted amount allowed gap: 1 minor unit, or 0.1 % of the converted amount if larger. */
function close(got: number | null, want: number): boolean {
  return got !== null && Math.abs(got - want) <= Math.max(1, Math.floor(want / 1000));
}

const rowTotal = (row: SettleUpRow) => row.paid.reduce((a, b) => a + b, 0);

/** The row total in base minor units at `rate`, or null. */
const convertsTo = (row: SettleUpRow, rate: string | null, base: string) =>
  rate === null
    ? null
    : attempt(() => convertMinor(Math.abs(rowTotal(row)), rate, row.currency, base));

const inverseOf = (rate: string) => attempt(() => formatRate(invertRate(parseRate(rate))));

/**
 * Works out the file's own rates for a group with base currency `base`.
 * - A base row with a rate other than 1, or a converted amount other than its amount, shows that
 *   the file's main currency is not `base`: no file rate is used.
 * - Direction: "direct" when amount x rate gives the converted amount, "inverse" when amount /
 *   rate does; the one more rows confirm wins, "direct" on a tie.
 * - A foreign row with a readable rate gets our rate: the rate, or its inverse rounded once.
 */
export function resolveFileRates(file: SettleUpFile, base: string, enabled = true): FileRates {
  const { usable, votes, read, invalidLines } = readRates(file, base, enabled);
  const direction = votes < 0 ? 'inverse' : 'direct';
  const byLine = new Map<number, string>();
  const convertedDiffers: number[] = [];
  for (const row of usable ? file.rows : []) {
    const fileRate = read.get(row.line);
    if (fileRate === undefined) continue;
    const ours = direction === 'direct' ? fileRate : inverseOf(fileRate);
    if (ours === null) {
      invalidLines.push(row.line);
      continue;
    }
    byLine.set(row.line, ours);
    const converted = convertedOf(row, base);
    if (converted === null || rowTotal(row) === 0) continue;
    if (!close(convertsTo(row, ours, base), converted)) convertedDiffers.push(row.line);
  }
  return { usable, direction, byLine, invalidLines, convertedDiffers };
}

/** The readable rate of each foreign row, and the votes for "direct" (+) and "inverse" (-). */
function readRates(file: SettleUpFile, base: string, enabled: boolean) {
  const invalidLines: number[] = [];
  const read = new Map<number, string>();
  let usable = enabled;
  let votes = 0;
  for (const row of file.rows) {
    if (row.exchangeRate === null) continue;
    const rate = readFileRate(row.exchangeRate);
    const converted = convertedOf(row, base);
    if (row.currency === base) {
      const differs = converted !== null && converted !== Math.abs(rowTotal(row));
      if (rate !== null && (rate !== '1' || differs)) usable = false;
    } else if (rate === null) {
      invalidLines.push(row.line);
    } else {
      read.set(row.line, rate);
      if (converted !== null && rowTotal(row) !== 0) votes += vote(row, rate, converted, base);
    }
  }
  return { usable, votes, read, invalidLines };
}

/** +1 when the rate converts the row to `converted`, -1 when its inverse does; both cancel. */
function vote(row: SettleUpRow, rate: string, converted: number, base: string): number {
  const direct = close(convertsTo(row, rate, base), converted);
  const inverse = close(convertsTo(row, inverseOf(rate), base), converted);
  return Number(direct) - Number(inverse);
}

/**
 * Currencies other than `base` with a row that has no usable file rate, in code order: each needs
 * a manual rate. `useFileRates` false asks for every foreign currency.
 */
export function requiredSettleUpRates(
  file: SettleUpFile,
  baseCurrency: string,
  useFileRates = true,
): string[] {
  const { byLine } = resolveFileRates(file, baseCurrency, useFileRates);
  const codes = new Set<string>();
  for (const row of file.rows) {
    if (row.currency !== baseCurrency && !byLine.has(row.line)) codes.add(row.currency);
  }
  return [...codes].sort();
}
