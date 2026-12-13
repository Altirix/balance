import { describe, expect, it } from 'vitest';
import type { Summary } from '@balance/core';
import { heatModel } from '../src/features/summary';
import { categoryById } from '@balance/schema';
import {
  categoryRows,
  formatWhole,
  monthBars,
  periodLabel,
  spanLine,
} from '../src/features/summary/view';

function result(over: Partial<Summary>): Summary {
  return {
    currency: 'EUR',
    total: 0,
    count: 0,
    byCategory: [],
    byMember: [],
    byMonth: [],
    byDay: [],
    ...over,
  };
}

describe('summary header and total (board Summaries)', () => {
  it('names the period in the header pill', () => {
    expect(periodLabel('thisMonth', { from: '2026-06-01', to: '2026-06-30' })).toBe('Jun 2026');
    expect(periodLabel('lastMonth', { from: '2026-05-01', to: '2026-05-31' })).toBe('May 2026');
    expect(periodLabel('thisYear', { from: '2026-01-01', to: '2026-12-31' })).toBe('2026');
    expect(periodLabel('all', { from: null, to: null })).toBe('All time');
  });

  it('rounds to whole units for averages and month bars', () => {
    expect(formatWhole(7245, 'EUR')).toBe('€72');
    expect(formatWhole(118049, 'EUR')).toBe('€1,180');
    expect(formatWhole(4800, 'JPY')).toBe('¥4,800');
  });

  it('counts days from the first to the last day of spending, with the daily average', () => {
    const month = result({
      total: 65207,
      count: 23,
      byDay: [
        { date: '2026-06-02', total: 7240, count: 3 },
        { date: '2026-06-10', total: 3940, count: 2 },
      ],
    });
    expect(spanLine(month, 'thisMonth')).toEqual({
      text: '23 expenses over 9 days',
      perDay: '€72',
    });
    const year = result({
      total: 490200,
      count: 168,
      byDay: [
        { date: '2026-01-04', total: 100, count: 1 },
        { date: '2026-06-12', total: 100, count: 1 },
      ],
    });
    expect(spanLine(year, 'thisYear')).toEqual({
      text: '168 expenses over 6 months',
      perDay: null,
    });
  });
});

describe('summary cards', () => {
  it('hides empty months and keeps the older ones behind a button (gap 94)', () => {
    const totals = { '01': 38000, '05': 52000, '07': 61000, '08': 72000, '10': 38000, '12': 38000 };
    const model = monthBars(
      Object.entries(totals).map(([m, total]) => ({ month: `2026-${m}`, total })),
      { from: '2026-01-01', to: '2026-12-31' },
      '2026-12-13',
      'EUR',
    );
    expect(model.recent.map((r) => r.label)).toEqual(['Jul', 'Aug', 'Oct', 'Dec']);
    expect(model.older.map((r) => r.label)).toEqual(['Jan', 'May']);
    expect(model.recent[1]).toMatchObject({ amount: '€720', bar: 100 });
  });

  it('shows every month when the year is young', () => {
    const model = monthBars(
      [{ month: '2026-02', total: 1000 }],
      { from: '2026-01-01', to: '2026-12-31' },
      '2026-03-01',
      'EUR',
    );
    expect(model.recent.map((r) => r.label)).toEqual(['Feb']);
    expect(model.older).toEqual([]);
  });

  it('ends the day grid at the Sunday of this week, and shows a past month whole', () => {
    const days = [
      { date: '2026-06-02', total: 7240, count: 3 },
      { date: '2026-06-10', total: 3940, count: 2 },
    ];
    const june = { from: '2026-06-01', to: '2026-06-30' };
    // 1 June 2026 is a Monday: today the 10th gives two weeks, 1 to 14 June.
    const current = heatModel(days, june, '2026-06-10');
    expect(current?.weeks).toHaveLength(2);
    expect(current?.weeks[1]?.[6]?.date).toBe('2026-06-14');
    expect(heatModel(days, june, '2026-07-02')?.weeks).toHaveLength(5);
  });
});

describe('by category rows', () => {
  const rent = categoryById('rent').entityId;
  const state = { categories: new Map(), budgets: new Map() } as unknown as Parameters<
    typeof categoryRows
  >[0];
  const year = result({
    total: 240000,
    byCategory: [
      {
        categoryId: rent,
        name: 'Rent',
        icon: 'home',
        color: 'indigo',
        total: 240000,
        percent: 10000,
        count: 12,
        subcategories: [],
      },
    ],
  });

  it('shows cents for a month and whole amounts for a year (boards Summaries, SummaryYear)', () => {
    expect(categoryRows(state, year, null)[0]?.amount).toBe('€2,400.00');
    expect(categoryRows(state, year, null, true)[0]?.amount).toBe('€2,400');
    expect(categoryRows(state, year, null, true)[0]?.share).toBe('100%');
  });
});
