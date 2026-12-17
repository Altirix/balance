import { describe, expect, it } from 'vitest';
import { findRepeats, repeatKey, type RepeatRow } from '../../src/import/repeats';

/*
 * Repeat bills in an imported history (17 Dec): rows typed in by hand every month, as Settle Up
 * groups have them. Made-up names and amounts.
 */

let next = 0;
const row = (date: string, title: string, amount: number, currency = 'GBP'): RepeatRow => ({
  index: next++,
  date,
  title,
  amount,
  currency,
});

/** One row a month from `from` (YYYY-MM) on `day`, with the amount `amountOf(i)`. */
function monthly(
  from: string,
  count: number,
  day: number,
  title: (i: number) => string,
  amountOf: (i: number) => number,
) {
  const [y, m] = from.split('-').map(Number) as [number, number];
  return Array.from({ length: count }, (_, i) => {
    const month = m - 1 + i;
    const date = new Date(Date.UTC(y + Math.floor(month / 12), month % 12, day));
    return row(date.toISOString().slice(0, 10), title(i), amountOf(i));
  });
}

describe('names', () => {
  it('leaves out case, dates, months, prices and notes', () => {
    expect(repeatKey('Rent · Aug')).toBe('rent');
    expect(repeatKey('rent - september 2024')).toBe('rent');
    expect(repeatKey('Energy · 16th April 2024 - 25th July 2024 [16.68p/kWh]')).toBe('energy');
    expect(repeatKey('Gas (estimate)')).toBe('gas');
  });
});

describe('finding repeat bills', () => {
  it('makes rent with a yearly rise a bill with steps, run on the day most rows fall on', () => {
    const months = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ];
    const rows = monthly(
      '2024-01',
      24,
      1,
      (i) => `Rent ${months[i % 12]}`,
      (i) => (i < 12 ? 90000 : 92500),
    );
    // Two rows typed in a day or two late.
    rows[3] = { ...rows[3]!, date: '2024-04-03' };
    rows[7] = { ...rows[7]!, date: '2024-08-02' };
    const [rent] = findRepeats(rows);
    expect(rent).toMatchObject({
      title: 'Rent',
      monthly: true,
      day: 1,
      amountMode: 'steps',
      steps: [
        { from: '2024-01-01', amount: 90000 },
        { from: '2025-01-01', amount: 92500 },
      ],
      extra: [],
    });
    expect(rent?.runs).toHaveLength(24);
    expect(rent?.runs[3]).toMatchObject({ occurrence: '2024-04-01', index: rows[3]!.index });
  });

  it('makes a bill that changes every month vary', () => {
    const rows = monthly(
      '2025-01',
      8,
      27,
      () => 'Electricity',
      (i) => 6000 + ((i * 739) % 2500),
    );
    expect(findRepeats(rows)[0]).toMatchObject({ monthly: true, amountMode: 'varies', day: 27 });
  });

  it('gives late rows typed in together the free runs before them, and keeps a second copy an expense', () => {
    const rows = [
      ...monthly(
        '2025-01',
        3,
        15,
        () => 'Water',
        () => 2000,
      ),
      // April to June typed in on one day in June.
      row('2025-06-30', 'Water', 2000),
      row('2025-06-30', 'Water', 2000),
      row('2025-06-30', 'Water', 2000),
      // Paid twice in July.
      row('2025-07-15', 'Water', 2000),
      row('2025-07-16', 'Water', 2000),
    ];
    const copy = rows.at(-1)?.index;
    const [water] = findRepeats(rows, { slackDays: 3 });
    expect(water?.runs.map((r) => r.occurrence)).toEqual([
      '2025-01-15',
      '2025-02-15',
      '2025-03-15',
      '2025-04-15',
      '2025-05-15',
      '2025-06-15',
      '2025-07-15',
    ]);
    expect(water?.extra).toEqual([copy]);
    expect(water?.amountMode).toBe('same');
  });

  it('lists a name that comes back on no set month as not monthly', () => {
    const rows = ['2025-01-03', '2025-04-20', '2025-04-28', '2025-09-11', '2025-12-30'].map((d) =>
      row(d, 'Big shop', 15000),
    );
    expect(findRepeats(rows)[0]).toMatchObject({ title: 'Big shop', monthly: false });
  });

  it('keeps currencies apart and needs enough rows', () => {
    const rows = [
      ...monthly(
        '2025-01',
        4,
        5,
        () => 'Gym',
        () => 3000,
      ),
      ...monthly(
        '2025-01',
        3,
        5,
        () => 'Gym',
        () => 3500,
      ).map((r) => ({ ...r, currency: 'EUR' })),
    ];
    expect(findRepeats(rows).map((s) => [s.currency, s.runs.length])).toEqual([['GBP', 4]]);
  });
});
