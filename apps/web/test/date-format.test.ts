import { describe, expect, it } from 'vitest';
import {
  shiftDay,
  clockOf,
  daysBetween,
  formatDateLong,
  formatDateTime,
  formatDayHeading,
  formatShortDate,
  shiftMonth,
  formatUntil,
  shortDatesFor,
} from '../src/group/format';

describe('calendar dates', () => {
  const today = '2026-12-13';

  it.each([
    ['a day heading of this year', formatDayHeading('2026-12-08', today), 'Tue 8 Dec'],
    ['a day heading of another year', formatDayHeading('2025-06-05', today), 'Thu 5 Jun 2025'],
    ['a day heading that does not read, as it is', formatDayHeading('nope', today), 'nope'],
    ['a long date in UTC, never a day off', formatDateLong('2027-01-05'), '5 January 2027'],
    ['the month after December', shiftMonth('2026-12', 1), '2027-01'],
    ['the month before January', shiftMonth('2026-01', -1), '2025-12'],
    ['the day before 1 March', shiftDay('2026-03-01', -1), '2026-02-28'],
    ['the days from 2 to 10 June', daysBetween('2026-06-02', '2026-06-10'), 8],
    ['the days from 11 to 10 June, backwards', daysBetween('2026-06-11', '2026-06-10'), -1],
    ['a 24-hour clock with two digits', clockOf('2025-01-01T00:07:00.000Z', 'UTC'), '00:07'],
    ['no clock for a timestamp that does not read', clockOf('not a time', 'UTC'), ''],
    ['no date and time for a timestamp that does not read', formatDateTime('not a time'), ''],
  ])('writes %s', (_, got, want) => {
    expect(got).toBe(want);
  });
});

describe('short dates in one list', () => {
  const today = '2026-12-17';

  it('leaves the year off when every date is in this year', () => {
    const dates = ['2026-11-19', '2026-12-19'];
    const day = shortDatesFor(dates, today);
    expect(dates.map(day)).toEqual(['19 Nov', '19 Dec']);
  });

  it('shows the year on every date once one is in another year', () => {
    const dates = ['2026-12-19', '2027-01-19', '2027-02-19'];
    const day = shortDatesFor(dates, today);
    expect(dates.map(day)).toEqual(['19 Dec 2026', '19 Jan 2027', '19 Feb 2027']);
  });

  it('ignores a date not picked yet', () => {
    const day = shortDatesFor(['', '2026-12-19'], today);
    expect(day('2026-12-19')).toBe('19 Dec');
  });

  it('matches a lone date shown on its own', () => {
    const day = shortDatesFor(['2025-09-03'], today);
    expect(day('2025-09-03')).toBe(formatShortDate('2025-09-03', today));
  });
});

describe('date and time of an instant', () => {
  it('writes British English whatever the browser language, like the text around it', () => {
    // Noon UTC is the 7th in every zone from UTC-11 to UTC+11, wherever the test runs.
    const text = formatDateTime('2026-12-07T12:00:00Z');

    expect(text).toMatch(/^7 Dec 2026, \d\d:\d\d$/);
  });
});

describe('how far off a date is', () => {
  it.each([
    ['2026-12-16', 'in 1 day'],
    ['2026-12-28', 'in 13 days'],
    ['2026-12-29', 'in 2 weeks'],
    ['2027-01-14', 'in 4 weeks'],
    ['2027-01-15', 'in 1 month'],
    ['2027-12-14', 'in 11 months'],
    ['2027-12-15', 'in 1 year'],
  ])('says %s from 15 Dec 2026 is %s', (date, words) => {
    expect(formatUntil('2026-12-15', date)).toBe(words);
  });
});
