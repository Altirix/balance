import { describe, expect, it } from 'vitest';
import { formatDateTime, formatShortDate, shortDatesFor } from '../src/group/format';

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
