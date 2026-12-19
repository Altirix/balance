import type { RateTable } from '@balance/core';
import type { RatesRange } from '../api/client';
import type { BalanceDb, FxRateRow } from '../db/store';
import { MAX_RATES_RANGE_DAYS } from '@balance/schema';

const DAY_MS = 86_400_000;

/** Pivot of an empty cache: the default provider's base (D12, Frankfurter). */
const DEFAULT_PIVOT = 'EUR';

function dayIndex(date: string): number {
  return Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
}

function fromDayIndex(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** `date` plus `days` calendar days (`YYYY-MM-DD`, no time zone). */
export function addDays(date: string, days: number): string {
  return fromDayIndex(dayIndex(date) + days);
}

/** Calendar date in UTC of a time in ms since epoch. Provider dates have no time zone. */
export function utcDate(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** A rates request: `from` to `to`, both included. */
export interface DateRange {
  from: string;
  to: string;
}

/**
 * Merges date ranges into as few requests as possible: overlapping or touching ranges join, and
 * no request spans more than `MAX_RATES_RANGE_DAYS` days (the server limit). Sorted by start date.
 */
export function mergeRanges(ranges: readonly DateRange[]): DateRange[] {
  const sorted = ranges
    .filter((r) => r.from <= r.to)
    .map((r) => ({ from: dayIndex(r.from), to: dayIndex(r.to) }))
    .sort((a, b) => a.from - b.from || a.to - b.to);
  const out: { from: number; to: number }[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last !== undefined && r.from <= last.to + 1 && r.to - last.from < MAX_RATES_RANGE_DAYS) {
      last.to = Math.max(last.to, r.to);
      continue;
    }
    // Split one long range into allowed pieces.
    for (let start = r.from; start <= r.to; start += MAX_RATES_RANGE_DAYS) {
      out.push({ from: start, to: Math.min(r.to, start + MAX_RATES_RANGE_DAYS - 1) });
    }
  }
  return out.map((r) => ({ from: fromDayIndex(r.from), to: fromDayIndex(r.to) }));
}

/**
 * Stores one rates reply. Every row of a day in the reply is replaced, so a day reads as the
 * provider published it. Rows of another provider base are dropped: the cache holds one pivot.
 */
export async function storeRates(db: BalanceDb, range: RatesRange): Promise<void> {
  const rows: FxRateRow[] = [];
  for (const [date, quotes] of Object.entries(range.days)) {
    for (const [quote, rate] of Object.entries(quotes)) {
      rows.push({ date, quote, base: range.base, rate });
    }
  }
  await db.transaction('rw', ['fx_rates'], async (tx) => {
    const otherBase = (await tx.fx_rates.toArray()).filter((r) => r.base !== range.base);
    await tx.fx_rates.bulkDelete(otherBase.map((r): [string, string] => [r.date, r.quote]));
    const dates = Object.keys(range.days).map((date) => IDBKeyRange.only(date));
    await tx.fx_rates.deleteWhere('date', dates);
    await tx.fx_rates.bulkPut(rows);
  });
}

/**
 * Deletes cached rates older than `MAX_RATES_RANGE_DAYS` before `today`: the kept window fits one
 * rates request.
 */
export async function pruneRates(db: BalanceDb, today: string): Promise<void> {
  const old = IDBKeyRange.upperBound(addDays(today, -MAX_RATES_RANGE_DAYS), true);
  await db.fx_rates.deleteWhere('date', old);
}

/**
 * The cached rates as a core `RateTable` (`lockRate`, `nearestCachedRate`,
 * `planRateConfirmations`). The pivot is the base of the newest row; an empty cache gives an
 * empty table with pivot EUR, which locks nothing but the same currency.
 */
export async function loadRateTable(db: BalanceDb): Promise<RateTable> {
  const rows = await db.fx_rates.select('date');
  const pivot = rows[rows.length - 1]?.base ?? DEFAULT_PIVOT;
  const days: Record<string, Record<string, string>> = {};
  for (const row of rows) {
    if (row.base !== pivot) continue;
    (days[row.date] ??= {})[row.quote] = row.rate;
  }
  return { pivot, days };
}

/**
 * A short text that changes when the cached rates change (a new day, a new quote, a different
 * rate). Used to see if a refresh brought new data. It is not a security hash.
 */
export async function rateCacheSignature(db: BalanceDb): Promise<string> {
  const rows = await db.fx_rates.toArray();
  let hash = 0x811c9dc5;
  for (const row of rows) {
    const text = `${row.date}|${row.quote}|${row.base}|${row.rate};`;
    for (let i = 0; i < text.length; i += 1) {
      hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
    }
  }
  return `${rows.length}:${hash.toString(16)}`;
}
