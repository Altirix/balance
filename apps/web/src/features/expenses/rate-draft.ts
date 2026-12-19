import {
  chooseRate,
  FxError,
  lockRate,
  MoneyError,
  nearestCachedRate,
  rateIsFinal,
  type RateTable,
} from '@balance/core';
import type { RateSource } from '@balance/schema';
import type { BalanceDb } from '../../db/store';
import { loadRateTable } from '../../fx/cache';

/** A rate the form can save: canonical text, source, and published date (null for manual). */
export interface ReadyRate {
  status: 'ready';
  rate: string;
  source: RateSource;
  rateDate: string | null;
}

/**
 * The rate of a foreign expense or settlement (D11, D12, D13): one to save (`provisional` is the
 * last cached rate), none in the cache for the pair so the form asks for one, or a typed rate
 * core refuses.
 */
export type RateChoice =
  ReadyRate | { status: 'needs-manual' } | { status: 'manual-invalid'; code: string };

export interface DraftRateInput {
  table: RateTable;
  /** `YYYY-MM-DD` in the group time zone. */
  date: string;
  currency: string;
  baseCurrency: string;
  /** A typed rate always wins (section 4.2). */
  manual?: string | null;
}

/**
 * Manual, else the provider lock from the cache when it is final (offline or before today's rate
 * exists it is not), else a provisional rate (`nearestCachedRate`), else `needs-manual`.
 */
export function chooseDraftRate(input: DraftRateInput): RateChoice {
  const { table, date, currency, baseCurrency } = input;
  const manual = input.manual?.trim() ?? '';
  try {
    if (manual !== '') {
      const lock = chooseRate({ manual, lock: { status: 'missing', reason: 'NO_RATE_IN_WINDOW' } });
      return lock.status === 'locked' ? ready(lock) : { status: 'needs-manual' };
    }
  } catch (error) {
    if (error instanceof FxError) return { status: 'manual-invalid', code: error.code };
    throw error;
  }
  try {
    const locked = lockRate({ table, expenseDate: date, from: currency, to: baseCurrency });
    const final =
      locked.status === 'locked' && rateIsFinal(table, date, currency, baseCurrency)
        ? locked
        : ({ status: 'missing', reason: 'NO_RATE_IN_WINDOW' } as const);
    const cached =
      final.status === 'locked' ? null : nearestCachedRate(table, date, currency, baseCurrency);
    const lock = chooseRate({ lock: final, provisional: cached });
    return lock.status === 'locked' ? ready(lock) : { status: 'needs-manual' };
  } catch (error) {
    // A bad date or an unknown currency: nothing usable in the cache.
    if (error instanceof FxError || error instanceof MoneyError) return { status: 'needs-manual' };
    throw error;
  }
}

function ready(lock: { rate: string; source: RateSource; rateDate: string | null }): ReadyRate {
  return { status: 'ready', rate: lock.rate, source: lock.source, rateDate: lock.rateDate };
}

export async function chooseCachedRate(
  db: BalanceDb,
  input: Omit<DraftRateInput, 'table'>,
): Promise<RateChoice> {
  return chooseDraftRate({ ...input, table: await loadRateTable(db) });
}
