import { describe, expect, it } from 'vitest';
import { MAX_RECURRING_CATCH_UP } from '@balance/schema';
import { RecurrenceError } from '../../src/calendar';
import {
  isOccurrence,
  nextOccurrence,
  nextOccurrences,
  occurrenceDate,
  occurrenceIndex,
  occurrencePeriod,
  type RecurrenceRule,
} from '../../src/recurrence';
import { rule, runs } from './helpers';

function expectCode(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(RecurrenceError);
    expect((error as RecurrenceError).code).toBe(code);
    return;
  }
  throw new Error(`expected ${code}`);
}

describe('run dates (04 Algorithms section 8.3 examples)', () => {
  it.each([
    ['daily', '2028-02-27', ['2028-02-27', '2028-02-28', '2028-02-29', '2028-03-01', '2028-03-02']],
    [
      'weekly',
      '2026-12-04',
      ['2026-12-04', '2026-12-11', '2026-12-18', '2026-12-25', '2027-01-01'],
    ],
    [
      'monthly',
      '2027-01-31',
      ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31'],
    ],
    [
      'monthly',
      '2027-11-30',
      ['2027-11-30', '2027-12-30', '2028-01-30', '2028-02-29', '2028-03-30'],
    ],
    [
      'yearly',
      '2024-02-29',
      ['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29'],
    ],
  ] as const)('%s from %s', (frequency, anchor, expected) => {
    expect(runs(rule(frequency, anchor), 5)).toEqual(expected);
  });
});

describe('month-end clamp without drift', () => {
  it.each([
    // anchor, day_of_month, first runs
    ['2027-01-31', null, ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']],
    ['2028-01-31', null, ['2028-01-31', '2028-02-29', '2028-03-31', '2028-04-30', '2028-05-31']],
    ['2027-01-30', null, ['2027-01-30', '2027-02-28', '2027-03-30', '2027-04-30', '2027-05-30']],
    ['2027-01-29', null, ['2027-01-29', '2027-02-28', '2027-03-29', '2027-04-29', '2027-05-29']],
    ['2028-01-29', null, ['2028-01-29', '2028-02-29', '2028-03-29', '2028-04-29', '2028-05-29']],
    ['2027-08-31', null, ['2027-08-31', '2027-09-30', '2027-10-31', '2027-11-30', '2027-12-31']],
    // day_of_month later than the anchor day: the bill aims for month end from a short month.
    ['2027-02-28', 31, ['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31', '2027-06-30']],
    ['2027-04-30', 31, ['2027-04-30', '2027-05-31', '2027-06-30', '2027-07-31', '2027-08-31']],
    // day_of_month equal to the anchor day changes nothing.
    ['2027-01-15', 15, ['2027-01-15', '2027-02-15', '2027-03-15', '2027-04-15', '2027-05-15']],
    // day_of_month before the anchor day: the first run is in the next month, never before.
    ['2027-01-20', 5, ['2027-02-05', '2027-03-05', '2027-04-05', '2027-05-05', '2027-06-05']],
  ] as const)('monthly %s day %s', (anchor, dom, expected) => {
    expect(runs(rule('monthly', anchor, { day_of_month: dom }), 5)).toEqual(expected);
  });

  it('keeps the anchor day for 12 years of a day 31 bill (P23)', () => {
    const dates = runs(rule('monthly', '2027-01-31'), 144);
    for (const d of dates) {
      const [y, m] = [Number(d.slice(0, 4)), Number(d.slice(5, 7))];
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      expect(Number(d.slice(8))).toBe(Math.min(31, last));
    }
  });
});

describe('leap years', () => {
  it.each([
    ['2000-02-29', ['2000-02-29', '2001-02-28', '2002-02-28', '2003-02-28', '2004-02-29']],
    ['2096-02-29', ['2096-02-29', '2097-02-28', '2098-02-28', '2099-02-28', '2100-02-28']],
    ['2027-02-28', ['2027-02-28', '2028-02-28', '2029-02-28', '2030-02-28', '2031-02-28']],
  ] as const)('yearly from %s (2000 is leap, 2100 is not)', (anchor, expected) => {
    expect(runs(rule('yearly', anchor), 5)).toEqual(expected);
  });

  it('yearly 29 February with interval 4 stays on 29 February until 2100', () => {
    expect(runs(rule('yearly', '2088-02-29', { interval: 4 }), 5)).toEqual([
      '2088-02-29',
      '2092-02-29',
      '2096-02-29',
      '2100-02-28',
    ]);
  });

  it('weekly runs cross 29 February', () => {
    expect(runs(rule('weekly', '2028-02-22'), 3)).toEqual([
      '2028-02-22',
      '2028-02-29',
      '2028-03-07',
    ]);
  });
});

describe('year boundaries', () => {
  it.each([
    ['weekly', '2027-12-27', ['2027-12-27', '2028-01-03', '2028-01-10']],
    ['monthly', '2027-12-31', ['2027-12-31', '2028-01-31', '2028-02-29']],
    ['monthly', '2027-11-30', ['2027-11-30', '2027-12-30', '2028-01-30']],
    ['yearly', '2027-12-31', ['2027-12-31', '2028-12-31', '2029-12-31']],
    ['yearly', '2027-01-01', ['2027-01-01', '2028-01-01', '2029-01-01']],
  ] as const)('%s from %s', (frequency, anchor, expected) => {
    expect(runs(rule(frequency, anchor), 3)).toEqual(expected);
  });
});

describe('interval', () => {
  it.each([
    ['weekly', '2027-01-01', 2, ['2027-01-01', '2027-01-15', '2027-01-29', '2027-02-12']],
    ['monthly', '2027-01-31', 3, ['2027-01-31', '2027-04-30', '2027-07-31', '2027-10-31']],
    ['monthly', '2027-11-30', 3, ['2027-11-30', '2028-02-29', '2028-05-30', '2028-08-30']],
    ['yearly', '2027-03-01', 2, ['2027-03-01', '2029-03-01', '2031-03-01', '2033-03-01']],
  ] as const)('%s from %s every %i', (frequency, anchor, interval, expected) => {
    expect(runs(rule(frequency, anchor, { interval }), 4)).toEqual(expected);
  });

  it('day_of_month before the anchor day moves the first run by one month, not by the interval', () => {
    expect(runs(rule('monthly', '2027-01-20', { day_of_month: 5, interval: 3 }), 3)).toEqual([
      '2027-02-05',
      '2027-05-05',
      '2027-08-05',
    ]);
  });
});

describe('end conditions', () => {
  it('end_date is inclusive', () => {
    const r = rule('monthly', '2027-01-31', { end_date: '2027-04-30' });
    expect(runs(r, 10)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
    expect(nextOccurrence(r, '2027-04-30')).toBeNull();
  });

  it('end_date between runs', () => {
    const r = rule('weekly', '2027-01-01', { end_date: '2027-01-20' });
    expect(runs(r, 10)).toEqual(['2027-01-01', '2027-01-08', '2027-01-15']);
  });

  it('end_date equal to the anchor gives one run', () => {
    expect(runs(rule('yearly', '2027-01-01', { end_date: '2027-01-01' }), 10)).toEqual([
      '2027-01-01',
    ]);
  });

  it('count limits the runs from the anchor', () => {
    const r = rule('monthly', '2027-01-31', { count: 3 });
    expect(runs(r, 10)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31']);
    expect(occurrenceDate(r, 2)).toBe('2027-03-31');
    expect(occurrenceDate(r, 3)).toBeNull();
    expect(occurrenceIndex(r, '2027-04-30')).toBeNull();
  });

  it('the schedule ends after the last schema year', () => {
    const weekly = runs(rule('weekly', '2100-12-17'), 10);
    expect(weekly).toEqual(['2100-12-17', '2100-12-24', '2100-12-31']);
    expect(runs(rule('monthly', '2100-11-30'), 10)).toEqual(['2100-11-30', '2100-12-30']);
    expect(nextOccurrence(rule('yearly', '2099-06-01'), '2100-06-01')).toBeNull();
  });
});

describe('lookup', () => {
  const r = rule('monthly', '2027-01-31');

  it('occurrenceIndex finds runs and rejects other dates', () => {
    expect(occurrenceIndex(r, '2027-01-31')).toBe(0);
    expect(occurrenceIndex(r, '2027-02-28')).toBe(1);
    expect(occurrenceIndex(r, '2035-02-28')).toBe(97);
    expect(occurrenceIndex(r, '2027-02-27')).toBeNull();
    expect(occurrenceIndex(r, '2026-12-31')).toBeNull();
    expect(isOccurrence(r, '2028-02-29')).toBe(true);
    expect(isOccurrence(r, '2028-02-28')).toBe(false);
  });

  it('nextOccurrence is strictly after the date', () => {
    expect(nextOccurrence(r, null)).toBe('2027-01-31');
    expect(nextOccurrence(r, '2026-01-01')).toBe('2027-01-31');
    expect(nextOccurrence(r, '2027-01-31')).toBe('2027-02-28');
    expect(nextOccurrence(r, '2027-02-27')).toBe('2027-02-28');
    expect(nextOccurrence(r, '2027-02-28')).toBe('2027-03-31');
    expect(nextOccurrence(r, '2099-12-31')).toBe('2100-01-31');
  });

  it('nextOccurrences gives the preview (05 User flows h: next 3 dates)', () => {
    expect(nextOccurrences(r, '2027-03-15', 3)).toEqual(['2027-03-31', '2027-04-30', '2027-05-31']);
    expect(nextOccurrences(r, null, 0)).toEqual([]);
  });

  it('occurrencePeriod runs to the day before the next run (section 6.4)', () => {
    expect(occurrencePeriod(r, '2027-01-31')).toEqual({ start: '2027-01-31', end: '2027-02-27' });
    expect(occurrencePeriod(r, '2028-02-29')).toEqual({ start: '2028-02-29', end: '2028-03-30' });
    const july = rule('monthly', '2027-07-01');
    expect(occurrencePeriod(july, '2027-07-01')).toEqual({
      start: '2027-07-01',
      end: '2027-07-31',
    });
    const ending = rule('weekly', '2027-01-01', { end_date: '2027-01-01' });
    expect(occurrencePeriod(ending, '2027-01-01')).toEqual({
      start: '2027-01-01',
      end: '2027-01-07',
    });
    expectCode(() => occurrencePeriod(r, '2027-02-01'), 'NOT_AN_OCCURRENCE');
  });
});

describe('validation', () => {
  const base = rule('monthly', '2027-01-31');

  it.each<[string, Partial<RecurrenceRule>, string]>([
    ['unknown frequency', { frequency: 'hourly' as never }, 'RULE_INVALID'],
    ['bad anchor shape', { anchor_date: '2027-1-31' }, 'DATE_INVALID'],
    ['anchor not in calendar', { anchor_date: '2027-02-29' }, 'DATE_INVALID'],
    ['anchor before 2000', { anchor_date: '1999-12-31' }, 'DATE_INVALID'],
    ['day_of_month 0', { day_of_month: 0 }, 'RULE_INVALID'],
    ['day_of_month 32', { day_of_month: 32 }, 'RULE_INVALID'],
    ['interval 0', { interval: 0 }, 'RULE_INVALID'],
    ['interval 1.5', { interval: 1.5 }, 'RULE_INVALID'],
    ['count 0', { count: 0 }, 'RULE_INVALID'],
    ['end before anchor', { end_date: '2027-01-30' }, 'RULE_INVALID'],
  ])('%s', (_name, patch, code) => {
    expectCode(() => occurrenceDate({ ...base, ...patch }, 0), code);
  });

  it('rejects a negative index and a limit above the cap', () => {
    expectCode(() => occurrenceDate(base, -1), 'RULE_INVALID');
    expectCode(() => nextOccurrences(base, null, MAX_RECURRING_CATCH_UP + 1), 'LIMIT_INVALID');
    expect(nextOccurrences(base, null, MAX_RECURRING_CATCH_UP)).toHaveLength(
      MAX_RECURRING_CATCH_UP,
    );
  });
});
