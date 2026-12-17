import { describe, expect, it } from 'vitest';
import { formatShortDate, shortDatesFor } from '../src/group/format';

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
