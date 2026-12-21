import { describe, expect, it } from 'vitest';
import { MAX_RECURRING_CATCH_UP } from '@balance/schema';
import { RecurrenceError } from '../../src/calendar';
import { dueOccurrences, dueOccurrencesOn } from '../../src/recurrence';
import { localDate } from '../../src/calendar';
import { rule, runs } from './helpers';

function at(iso: string): Date {
  return new Date(iso);
}

describe('local date in the group time zone (D28)', () => {
  it.each([
    // Europe/London: spring forward 2027-03-28 01:00 UTC, fall back 2027-10-31 01:00 UTC.
    ['Europe/London', '2027-03-27T23:59:59Z', '2027-03-27'],
    ['Europe/London', '2027-03-28T00:30:00Z', '2027-03-28'],
    ['Europe/London', '2027-03-28T22:59:59Z', '2027-03-28'],
    ['Europe/London', '2027-03-28T23:00:00Z', '2027-03-29'],
    ['Europe/London', '2027-10-30T22:59:59Z', '2027-10-30'],
    ['Europe/London', '2027-10-30T23:00:00Z', '2027-10-31'],
    ['Europe/London', '2027-10-31T23:59:59Z', '2027-10-31'],
    ['Europe/London', '2027-11-01T00:00:00Z', '2027-11-01'],
    // America/New_York: spring forward 2027-03-14, fall back 2027-11-07.
    ['America/New_York', '2027-03-14T04:59:59Z', '2027-03-13'],
    ['America/New_York', '2027-03-14T05:00:00Z', '2027-03-14'],
    ['America/New_York', '2027-03-15T03:59:59Z', '2027-03-14'],
    ['America/New_York', '2027-03-15T04:00:00Z', '2027-03-15'],
    ['America/New_York', '2027-11-07T03:59:59Z', '2027-11-06'],
    ['America/New_York', '2027-11-07T04:00:00Z', '2027-11-07'],
    ['America/New_York', '2027-11-08T04:59:59Z', '2027-11-07'],
    ['America/New_York', '2027-11-08T05:00:00Z', '2027-11-08'],
    // Pacific/Apia skipped 2011-12-30: 23:59:59 on 29 December was followed by 00:00 on 31.
    ['Pacific/Apia', '2011-12-30T09:59:59Z', '2011-12-29'],
    ['Pacific/Apia', '2011-12-30T10:00:00Z', '2011-12-31'],
    // Asia/Kolkata: UTC+05:30, no DST.
    ['Asia/Kolkata', '2027-02-27T18:29:59Z', '2027-02-27'],
    ['Asia/Kolkata', '2027-02-27T18:30:00Z', '2027-02-28'],
    ['Asia/Kolkata', '2026-12-31T18:30:00Z', '2027-01-01'],
    ['UTC', '2027-12-31T23:59:59Z', '2027-12-31'],
  ])('%s at %s is %s', (zone, instant, expected) => {
    expect(localDate(zone, at(instant))).toBe(expected);
    expect(localDate(zone, at(instant).getTime())).toBe(expected);
  });

  it('rejects an unknown zone and an invalid instant', () => {
    expect(() => localDate('Foo/Bar', 0)).toThrow(RecurrenceError);
    expect(() => localDate('UTC', Number.NaN)).toThrow(/DATE_INVALID/);
  });
});

describe('catch-up across DST and zones', () => {
  it.each([
    // A weekly run on the Sunday of the clock change is due at local midnight, not an hour off.
    ['Europe/London', 'daily', '2027-03-27', '2027-03-28T23:30:00Z', ['2027-03-28', '2027-03-29']],
    ['Europe/London', 'weekly', '2027-03-21', '2027-03-27T23:30:00Z', []],
    ['Europe/London', 'weekly', '2027-03-21', '2027-03-28T00:00:00Z', ['2027-03-28']],
    ['Europe/London', 'weekly', '2027-10-24', '2027-10-30T22:59:59Z', []],
    ['Europe/London', 'weekly', '2027-10-24', '2027-10-30T23:00:00Z', ['2027-10-31']],
    ['America/New_York', 'weekly', '2027-10-31', '2027-11-07T03:59:59Z', []],
    ['America/New_York', 'weekly', '2027-10-31', '2027-11-07T04:00:00Z', ['2027-11-07']],
    ['America/New_York', 'monthly', '2027-02-14', '2027-03-14T05:00:00Z', ['2027-03-14']],
    ['America/New_York', 'monthly', '2027-02-14', '2027-03-14T04:59:00Z', []],
    // Apia: the run of 2011-12-30 has no local day. It is due once 31 December starts.
    ['Pacific/Apia', 'weekly', '2011-12-23', '2011-12-30T09:59:59Z', []],
    ['Pacific/Apia', 'weekly', '2011-12-23', '2011-12-30T10:00:00Z', ['2011-12-30']],
    // Kolkata: 18:30 UTC is local midnight.
    ['Asia/Kolkata', 'monthly', '2027-01-31', '2027-02-27T18:29:59Z', []],
    ['Asia/Kolkata', 'monthly', '2027-01-31', '2027-02-27T18:30:00Z', ['2027-02-28']],
  ] as const)('%s %s from %s at %s', (zone, frequency, anchor, now, expected) => {
    const r = rule(frequency, anchor);
    const result = dueOccurrences({ rule: r, lastPosted: anchor, now: at(now), timeZone: zone });
    expect(result.due).toEqual(expected);
  });

  it('a whole year of weekly runs in New York lands on the same weekday (no hour drift)', () => {
    const r = rule('weekly', '2027-01-03');
    const result = dueOccurrences({
      rule: r,
      lastPosted: null,
      now: at('2028-01-01T12:00:00Z'),
      timeZone: 'America/New_York',
    });
    expect(result.due).toHaveLength(52);
    for (const d of result.due) expect(new Date(`${d}T00:00:00Z`).getUTCDay()).toBe(0);
  });
});

describe('catch-up (04 Algorithms section 8.2)', () => {
  it('reproduces the section 8.3 catch-up example', () => {
    const r = rule('monthly', '2026-09-15');
    const first = dueOccurrencesOn({ rule: r, lastPosted: '2026-09-15', today: '2026-11-20' });
    expect(first).toEqual({
      today: '2026-11-20',
      due: ['2026-10-15', '2026-11-15'],
      truncated: false,
      nextDue: '2026-12-15',
    });
    // Retry after a crash that posted 2026-10-15 only: 2026-11-15 is due again, once.
    const retry = dueOccurrencesOn({ rule: r, lastPosted: '2026-10-15', today: '2026-11-20' });
    expect(retry.due).toEqual(['2026-11-15']);
  });

  it('without a posted run, starts at the anchor and includes today', () => {
    const r = rule('weekly', '2026-12-04');
    expect(dueOccurrencesOn({ rule: r, lastPosted: null, today: '2026-12-03' }).due).toEqual([]);
    expect(dueOccurrencesOn({ rule: r, lastPosted: null, today: '2026-12-04' }).due).toEqual([
      '2026-12-04',
    ]);
  });

  it('catches up a long gap in date order, each run with its own date', () => {
    const r = rule('monthly', '2027-01-31');
    const result = dueOccurrencesOn({ rule: r, lastPosted: '2027-01-31', today: '2037-01-30' });
    expect(result.due).toHaveLength(119);
    expect(result.due.slice(0, 3)).toEqual(['2027-02-28', '2027-03-31', '2027-04-30']);
    expect(result.due.at(-1)).toBe('2036-12-31');
    expect(result.nextDue).toBe('2037-01-31');
    expect(result.due).toEqual(runs(r, 120).slice(1));
  });

  it('caps a catch-up at MAX_RECURRING_CATCH_UP and continues on the next tick', () => {
    expect(MAX_RECURRING_CATCH_UP).toBe(400);
    const r = rule('weekly', '2027-01-01');
    const today = '2039-01-01';
    const first = dueOccurrencesOn({ rule: r, lastPosted: null, today });
    expect(first.due).toHaveLength(400);
    expect(first.truncated).toBe(true);
    expect(first.nextDue).toBe('2034-09-01');
    const second = dueOccurrencesOn({ rule: r, lastPosted: first.due.at(-1) ?? null, today });
    expect(second.due[0]).toBe(first.nextDue);
    expect(second.truncated).toBe(false);
    expect(first.due.length + second.due.length).toBe(627);
    // The same tail when the worker resumes from the stored next_due instead.
    const viaNextDue = dueOccurrencesOn({
      rule: r,
      lastPosted: null,
      nextDue: first.nextDue,
      today,
    });
    expect(viaNextDue.due).toEqual(second.due);
  });

  it('honours a smaller limit and rejects one above the cap', () => {
    const r = rule('weekly', '2027-01-01');
    const result = dueOccurrencesOn({ rule: r, lastPosted: null, today: '2027-03-01', limit: 2 });
    expect(result).toEqual({
      today: '2027-03-01',
      due: ['2027-01-01', '2027-01-08'],
      truncated: true,
      nextDue: '2027-01-15',
    });
    expect(() =>
      dueOccurrencesOn({ rule: r, lastPosted: null, today: '2027-03-01', limit: 401 }),
    ).toThrow(/LIMIT_INVALID/);
  });

  it('stops at the end date and the count', () => {
    const ended = rule('monthly', '2027-01-31', { end_date: '2027-03-31' });
    expect(dueOccurrencesOn({ rule: ended, lastPosted: null, today: '2030-01-01' })).toEqual({
      today: '2030-01-01',
      due: ['2027-01-31', '2027-02-28', '2027-03-31'],
      truncated: false,
      nextDue: null,
    });
    const counted = rule('yearly', '2027-06-01', { count: 2 });
    const result = dueOccurrencesOn({
      rule: counted,
      lastPosted: '2027-06-01',
      today: '2040-01-01',
    });
    expect(result.due).toEqual(['2028-06-01']);
    expect(result.nextDue).toBeNull();
  });

  it('accepts a last posted date that is not a run (after a rule edit)', () => {
    const r = rule('monthly', '2027-01-10');
    const result = dueOccurrencesOn({ rule: r, lastPosted: '2027-02-15', today: '2027-04-10' });
    expect(result.due).toEqual(['2027-03-10', '2027-04-10']);
  });

  it('a paused bill has nothing due; after resume, runs before resume_from never post', () => {
    const r = rule('monthly', '2027-01-15');
    const paused = dueOccurrencesOn({
      rule: r,
      status: { paused: true, resumeFrom: null },
      lastPosted: '2027-01-15',
      today: '2027-06-20',
    });
    expect(paused).toEqual({ today: '2027-06-20', due: [], truncated: false, nextDue: null });
    const resumed = dueOccurrencesOn({
      rule: r,
      status: { paused: false, resumeFrom: '2027-05-01' },
      lastPosted: '2027-01-15',
      today: '2027-06-20',
    });
    expect(resumed.due).toEqual(['2027-05-15', '2027-06-15']);
    expect(resumed.nextDue).toBe('2027-07-15');
    // A resume_from on a run date includes that run.
    const onRun = dueOccurrencesOn({
      rule: r,
      status: { paused: false, resumeFrom: '2027-05-15' },
      lastPosted: '2027-01-15',
      today: '2027-05-15',
    });
    expect(onRun.due).toEqual(['2027-05-15']);
  });

  it('a schedule past its last run has nothing due', () => {
    const r = rule('weekly', '2100-12-17');
    const result = dueOccurrencesOn({ rule: r, lastPosted: '2100-12-31', today: '2100-12-31' });
    expect(result).toEqual({ today: '2100-12-31', due: [], truncated: false, nextDue: null });
  });

  it('rejects an invalid today', () => {
    expect(() =>
      dueOccurrencesOn({ rule: rule('weekly', '2027-01-01'), lastPosted: null, today: 'today' }),
    ).toThrow(/DATE_INVALID/);
  });
});
