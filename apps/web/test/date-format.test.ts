import { describe, expect, it } from 'vitest';
import {
  addDays,
  daysBetween,
  formatDateLong,
  formatDateTime,
  formatDayHeading,
  formatShortDate,
  shiftMonth,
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
    ['the day before 1 March', addDays('2026-03-01', -1), '2026-02-28'],
  ])('writes %s', (_, got, want) => {
    expect(got).toBe(want);
  });

  it('counts whole days from one date to another, negative backwards', () => {
    expect(daysBetween('2026-06-02', '2026-06-10')).toBe(8);
    expect(daysBetween('2026-06-11', '2026-06-10')).toBe(-1);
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

  it('gives nothing for a timestamp that does not read', () => {
    expect(formatDateTime('not a time')).toBe('');
  });
});
