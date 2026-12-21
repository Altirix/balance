import { FxError, lockRate, MoneyError, rateIsFinal, type RateTable } from '@balance/core';

/** Why a run waits for a rate. Codes only, for the log. */
export type RateWaitCode = 'RATE_PENDING' | 'RATE_TABLE_INVALID';

/** The rate decision for one run of a foreign currency bill. */
export type RunRate =
  | { kind: 'rate'; rate: { rate: string; source: 'provider'; rateDate: string } }
  | { kind: 'wait'; code: RateWaitCode };

/**
 * The provider rate of one run date, or the order to wait. A run gets a rate only when it is
 * final (D13): `lockRate` finds the rate of the run date (or the latest earlier day within the
 * look-back window) and `rateIsFinal` says that a day on or after the run date publishes both
 * currencies. The rate keeps its published date (`rateDate`, the run's `rate_date`), which is
 * earlier than the run date on a weekend or holiday. Before that a later publication could still
 * give the run date its own rate, and a posted expense is never repriced by the worker. A run
 * that waits is not posted and the bill keeps its `next_due`, so the next tick asks again. Never
 * throws for a rate problem.
 */
export function lockRunRate(table: RateTable, date: string, from: string, to: string): RunRate {
  try {
    const lock = lockRate({ table, expenseDate: date, from, to });
    if (lock.status !== 'locked' || !rateIsFinal(table, date, from, to)) {
      return { kind: 'wait', code: 'RATE_PENDING' };
    }
    // A provider lock always names its published day: the run date or an earlier day (D12).
    const rateDate = lock.rateDate ?? date;
    return { kind: 'rate', rate: { rate: lock.rate, source: 'provider', rateDate } };
  } catch (err) {
    if (err instanceof FxError || err instanceof MoneyError) {
      return { kind: 'wait', code: 'RATE_TABLE_INVALID' };
    }
    throw err;
  }
}
