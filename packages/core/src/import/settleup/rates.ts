import { convertMinor } from '../../fx/convert';
import { formatRate, invertRate, parseRate, roundRate } from '../../fx/rate';
import { currencyExponent } from '../../money/currency';
import { parseDecimalMinor } from '../decimal';
import type { SettleUpFile, SettleUpRow } from './parse';

/** How the file writes its rates, compared with ours (base units for 1 unit of the row currency). */
export type FileRateDirection = 'direct' | 'inverse';

/** What the file's own rates give for one import (04 Algorithms section 11.5). */
export interface FileRates {
  /** False when the file's main currency is not the group base currency, or when turned off. */
  readonly usable: boolean;
  readonly direction: FileRateDirection;
  /** Our rate (canonical decimal string) for each row line whose file rate can be used. */
  readonly byLine: ReadonlyMap<number, string>;
  /** Lines with a rate cell that is not a usable rate. */
  readonly invalidLines: readonly number[];
  /** Lines whose converted amount does not fit the chosen rate. */
  readonly convertedDiffers: readonly number[];
}

/** Longest rate cell that is read. */
const MAX_RATE_TEXT = 40;

/**
 * Reads a rate cell exactly and rounds it once to 10 significant digits (section 4.2), since an
 * export may write more digits than a stored rate allows. Null when not a positive plain decimal
 * in the rate range.
 */
export function readFileRate(cell: string): string | null {
  const text = cell.trim();
  if (text.length > MAX_RATE_TEXT || !/^[0-9]+(?:\.[0-9]+)?$/.test(text)) return null;
  const dot = text.indexOf('.');
  const fraction = dot === -1 ? '' : text.slice(dot + 1);
  const digits = BigInt(dot === -1 ? text : text.slice(0, dot) + fraction);
  if (digits === 0n) return null;
  try {
    return formatRate(roundRate(digits, 10n ** BigInt(fraction.length)));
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
function close(got: number, want: number): boolean {
  return Math.abs(got - want) <= Math.max(1, Math.floor(want / 1000));
}

function convertsTo(amount: number, rate: string, row: SettleUpRow, base: string): number | null {
  try {
    return convertMinor(Math.abs(amount), rate, row.currency, base);
  } catch {
    return null;
  }
}

function rowTotal(row: SettleUpRow): number {
  let total = 0;
  for (const v of row.paid) total += v;
  return total;
}

/**
 * Works out the file's own rates for a group with base currency `base`.
 *
 * - A row in the base currency with a rate other than 1, or a converted amount other than its
 *   amount, shows that the file's main currency is not `base`: no file rate is used.
 * - Direction: a rate is "direct" when amount x rate gives the converted amount, "inverse" when
 *   amount / rate does. The file takes the direction that more rows confirm; "direct" on a tie
 *   or when no row has a converted amount.
 * - A foreign row with a readable rate gets our rate: the rate, or its inverse rounded once.
 */
export function resolveFileRates(file: SettleUpFile, base: string, enabled = true): FileRates {
  const invalidLines: number[] = [];
  let mainIsBase = enabled;
  let direct = 0;
  let inverse = 0;
  const read = new Map<number, string>();
  for (const row of file.rows) {
    if (row.exchangeRate === null) continue;
    const rate = readFileRate(row.exchangeRate);
    if (rate === null) {
      if (row.currency !== base) invalidLines.push(row.line);
      continue;
    }
    const converted = convertedOf(row, base);
    const total = rowTotal(row);
    if (row.currency === base) {
      if (rate !== '1' || (converted !== null && converted !== Math.abs(total))) mainIsBase = false;
      continue;
    }
    read.set(row.line, rate);
    if (converted === null || total === 0) continue;
    const a = convertsTo(total, rate, row, base);
    let b: number | null = null;
    try {
      b = convertsTo(total, formatRate(invertRate(parseRate(rate))), row, base);
    } catch {
      b = null;
    }
    if (a !== null && close(a, converted)) direct += 1;
    if (b !== null && close(b, converted)) inverse += 1;
  }
  const direction: FileRateDirection = inverse > direct ? 'inverse' : 'direct';
  const byLine = new Map<number, string>();
  const convertedDiffers: number[] = [];
  if (mainIsBase) {
    for (const row of file.rows) {
      const fileRate = read.get(row.line);
      if (fileRate === undefined) continue;
      let ours: string;
      try {
        ours = direction === 'direct' ? fileRate : formatRate(invertRate(parseRate(fileRate)));
      } catch {
        invalidLines.push(row.line);
        continue;
      }
      byLine.set(row.line, ours);
      const converted = convertedOf(row, base);
      const total = rowTotal(row);
      if (converted !== null && total !== 0) {
        const got = convertsTo(total, ours, row, base);
        if (got === null || !close(got, converted)) convertedDiffers.push(row.line);
      }
    }
  }
  return { usable: mainIsBase, direction, byLine, invalidLines, convertedDiffers };
}

/**
 * Currencies of the file other than `base` that need a manual rate from the wizard, in code
 * order: those with at least one row that has no usable file rate. `useFileRates` false asks
 * for every foreign currency.
 */
export function requiredSettleUpRates(
  file: SettleUpFile,
  baseCurrency: string,
  useFileRates = true,
): string[] {
  const fileRates = resolveFileRates(file, baseCurrency, useFileRates);
  const codes = new Set<string>();
  for (const row of file.rows) {
    if (row.currency === baseCurrency) continue;
    if (!fileRates.byLine.has(row.line)) codes.add(row.currency);
  }
  return [...codes].sort();
}
