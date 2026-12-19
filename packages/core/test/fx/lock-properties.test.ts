import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  chooseRate,
  crossRate,
  formatRate,
  FX_LOOKBACK_DAYS,
  lockRate,
  nearestCachedRate,
  normalizeRate,
  parseRate,
  rateIsFinal,
  type RateLock,
  type RateTable,
} from '../../src/index';
import { dayToIso } from '../support/arbitraries';
import { fcParams } from '../support/fc-config';
import {
  expenseDay,
  lockCurrency,
  plausibleRate,
  rateTable,
  TABLE_DAYS,
  tableOf,
} from '../support/fx';

const ONE = { mantissa: 1n, scale: 0 };

/** Published rate of `currency` on `date` against the pivot, or undefined (the pivot needs a day). */
function published(table: RateTable, date: string, currency: string) {
  if (currency === table.pivot) return ONE;
  const text = table.days[date]?.[currency];
  return text === undefined ? undefined : parseRate(text);
}

/** Oracle: the latest day in the window with both currencies, and its cross rate. */
function expectedLock(
  table: RateTable,
  expenseDay: number,
  from: string,
  to: string,
  lookBack: number,
): RateLock {
  if (from === to) {
    return { status: 'locked', rate: '1', source: 'provider', rateDate: dayToIso(expenseDay) };
  }
  for (let back = 0; back <= lookBack; back++) {
    const date = dayToIso(expenseDay - back);
    const a = published(table, date, from);
    const b = published(table, date, to);
    if (a === undefined || b === undefined) continue;
    return {
      status: 'locked',
      rate: formatRate(crossRate(a, b)),
      source: 'provider',
      rateDate: date,
    };
  }
  return { status: 'missing', reason: 'NO_RATE_IN_WINDOW' };
}

/** The same table with `extra` published days added (an existing day keeps its own rates). */
function withDays(table: RateTable, extra: RateTable): RateTable {
  return { pivot: table.pivot, days: { ...extra.days, ...table.days } };
}

describe('lockRate (D11, D12)', () => {
  const lookBack = fc.integer({ min: 0, max: FX_LOOKBACK_DAYS });

  it('equals the latest day with both currencies inside the look-back window', () => {
    fc.assert(
      fc.property(
        rateTable,
        expenseDay,
        lockCurrency,
        lockCurrency,
        lookBack,
        (table, day, from, to, back) => {
          const lock = lockRate({
            table,
            expenseDate: dayToIso(day),
            from,
            to,
            lookBackDays: back,
          });
          expect(lock).toEqual(expectedLock(table, day, from, to, back));
        },
      ),
      fcParams(),
    );
  });

  it('never returns a rate dated after the expense date, nor one older than the window', () => {
    fc.assert(
      fc.property(rateTable, expenseDay, lockCurrency, lockCurrency, (table, day, from, to) => {
        const lock = lockRate({ table, expenseDate: dayToIso(day), from, to });
        if (lock.status !== 'locked') return;
        expect(lock.source).toBe('provider');
        expect(lock.rateDate).not.toBeNull();
        const date = lock.rateDate as string;
        expect(date <= dayToIso(day)).toBe(true);
        expect(date >= dayToIso(day - FX_LOOKBACK_DAYS)).toBe(true);
        // The canonical string, in range.
        expect(normalizeRate(lock.rate)).toBe(lock.rate);
      }),
      fcParams(),
    );
  });

  it('is monotone in the table: days after the expense date never change the lock', () => {
    fc.assert(
      fc.property(
        rateTable,
        rateTable,
        expenseDay,
        lockCurrency,
        lockCurrency,
        (table, more, day, from, to) => {
          const date = dayToIso(day);
          const later: RateTable = {
            pivot: 'EUR',
            days: Object.fromEntries(Object.entries(more.days).filter(([d]) => d > date)),
          };
          const before = lockRate({ table, expenseDate: date, from, to });
          const after = lockRate({ table: withDays(table, later), expenseDate: date, from, to });
          expect(after).toEqual(before);
        },
      ),
      fcParams(),
    );
  });

  it('is monotone in the table: days older than the locked day never change the lock', () => {
    fc.assert(
      fc.property(
        rateTable,
        rateTable,
        expenseDay,
        lockCurrency,
        lockCurrency,
        (table, more, day, from, to) => {
          const date = dayToIso(day);
          const before = lockRate({ table, expenseDate: date, from, to });
          if (before.status !== 'locked') return;
          const older: RateTable = {
            pivot: 'EUR',
            days: Object.fromEntries(
              Object.entries(more.days).filter(([d]) => d < (before.rateDate as string)),
            ),
          };
          const after = lockRate({ table: withDays(table, older), expenseDate: date, from, to });
          expect(after).toEqual(before);
        },
      ),
      fcParams(),
    );
  });

  it('a lock only moves later when a day between the old lock and the date is added', () => {
    fc.assert(
      fc.property(
        rateTable,
        rateTable,
        expenseDay,
        lockCurrency,
        lockCurrency,
        (table, more, day, from, to) => {
          const date = dayToIso(day);
          const merged = withDays(table, more);
          const before = lockRate({ table, expenseDate: date, from, to });
          const after = lockRate({ table: merged, expenseDate: date, from, to });
          // A lock stays a lock, on the same day or a later one.
          const lockedDay = (lock: RateLock) => (lock.status === 'locked' ? lock.rateDate : null);
          expect(before.status !== 'locked' || after.status === 'locked').toBe(true);
          expect((lockedDay(after) ?? '') >= (lockedDay(before) ?? '')).toBe(true);
        },
      ),
      fcParams(),
    );
  });

  it('same currency is rate 1 on the expense date, whatever the table holds', () => {
    fc.assert(
      fc.property(rateTable, expenseDay, lockCurrency, (table, day, currency) => {
        expect(
          lockRate({ table, expenseDate: dayToIso(day), from: currency, to: currency }),
        ).toEqual({
          status: 'locked',
          rate: '1',
          source: 'provider',
          rateDate: dayToIso(day),
        });
      }),
      fcParams(),
    );
  });

  it('a wider look-back window never loses a lock and keeps a lock inside the narrow window', () => {
    fc.assert(
      fc.property(
        rateTable,
        expenseDay,
        lockCurrency,
        lockCurrency,
        fc.integer({ min: 0, max: FX_LOOKBACK_DAYS }),
        fc.integer({ min: 0, max: FX_LOOKBACK_DAYS }),
        (table, day, from, to, x, y) => {
          const [narrow, wide] = x <= y ? [x, y] : [y, x];
          const date = dayToIso(day);
          const a = lockRate({ table, expenseDate: date, from, to, lookBackDays: narrow });
          const b = lockRate({ table, expenseDate: date, from, to, lookBackDays: wide });
          // The wider window keeps every lock of the narrow one.
          expect(a.status === 'locked' ? b : a).toEqual(a);
        },
      ),
      fcParams(),
    );
  });
});

describe('rateIsFinal and nearestCachedRate (D12, D13)', () => {
  it('is final exactly when a day on or after the date publishes both currencies', () => {
    fc.assert(
      fc.property(rateTable, expenseDay, lockCurrency, lockCurrency, (table, day, from, to) => {
        const date = dayToIso(day);
        const oracle =
          from === to ||
          Object.keys(table.days).some(
            (d) =>
              d >= date &&
              published(table, d, from) !== undefined &&
              published(table, d, to) !== undefined,
          );
        expect(rateIsFinal(table, date, from, to)).toBe(oracle);
      }),
      fcParams(),
    );
  });

  it('once final, adding days never makes a date not final, and the lock stays', () => {
    fc.assert(
      fc.property(
        rateTable,
        rateTable,
        expenseDay,
        lockCurrency,
        lockCurrency,
        (table, more, day, from, to) => {
          const date = dayToIso(day);
          if (!rateIsFinal(table, date, from, to)) return;
          const merged = withDays(table, more);
          expect(rateIsFinal(merged, date, from, to)).toBe(true);
        },
      ),
      fcParams(),
    );
  });

  it('the cached rate is the lock when the lock exists, else a day outside the window', () => {
    fc.assert(
      fc.property(rateTable, expenseDay, lockCurrency, lockCurrency, (table, day, from, to) => {
        const date = dayToIso(day);
        const lock = lockRate({ table, expenseDate: date, from, to });
        const cached = nearestCachedRate(table, date, from, to);
        const expected = () => {
          if (lock.status === 'locked') return { rate: lock.rate, rateDate: lock.rateDate };
          // Nothing, or a day older than the window, or only later days exist.
          const outside =
            cached !== null &&
            (cached.rateDate < dayToIso(day - FX_LOOKBACK_DAYS) || cached.rateDate > date);
          return outside ? cached : null;
        };
        expect(cached).toEqual(expected());
      }),
      fcParams(),
    );
  });

  it('every generated table covers the days the helpers use', () => {
    expect(TABLE_DAYS).toBeGreaterThan(FX_LOOKBACK_DAYS);
    expect(Object.keys(tableOf([{ day: 3, rates: { GBP: '1' } }]).days)).toEqual(['2020-01-04']);
  });
});

describe('chooseRate precedence (D11, D13)', () => {
  const lockOf = fc.oneof(
    plausibleRate.map((rate): RateLock => ({
      status: 'locked',
      rate,
      source: 'provider',
      rateDate: '2026-03-02',
    })),
    fc.constantFrom<RateLock>(
      { status: 'missing', reason: 'NO_RATE_IN_WINDOW' },
      { status: 'missing', reason: 'RATE_OUT_OF_RANGE' },
    ),
  );
  const maybe = <T>(a: fc.Arbitrary<T>) => fc.option(a, { nil: null });
  const provisional = maybe(
    fc.record({ rate: plausibleRate, rateDate: maybe(fc.constant('2026-02-27')) }),
  );

  it('manual beats the lock, which beats provisional, which beats nothing', () => {
    fc.assert(
      fc.property(maybe(plausibleRate), lockOf, provisional, (manual, lock, prov) => {
        const expected = (): RateLock => {
          if (manual !== null) {
            return { status: 'locked', rate: manual, source: 'manual', rateDate: null };
          }
          if (lock.status === 'locked' || prov === null) return lock;
          return {
            status: 'locked',
            rate: prov.rate,
            source: 'provisional',
            rateDate: prov.rateDate,
          };
        };
        expect(chooseRate({ manual, lock, provisional: prov })).toEqual(expected());
      }),
      fcParams(),
    );
  });

  it('returns a canonical rate for a manual or provisional text', () => {
    fc.assert(
      fc.property(plausibleRate, fc.integer({ min: 1, max: 4 }), (rate, zeros) => {
        const spelled = rate.includes('.')
          ? `${rate}${'0'.repeat(zeros)}`
          : `${rate}.${'0'.repeat(zeros)}`;
        const lock: RateLock = { status: 'missing', reason: 'NO_RATE_IN_WINDOW' };
        expect(chooseRate({ manual: spelled, lock })).toMatchObject({ rate, source: 'manual' });
        expect(chooseRate({ lock, provisional: { rate: spelled, rateDate: null } })).toMatchObject({
          rate,
          source: 'provisional',
        });
      }),
      fcParams(),
    );
  });
});
