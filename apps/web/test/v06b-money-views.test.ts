import { describe, expect, it } from 'vitest';
import { everyExpense, emptyState } from '@balance/core';
import { keyedLines } from '../src/features/activity/lines';
import { heatMove, summaryOf, weekCells, type HeatDay } from '../src/features/summary';

/*
 * Small pieces the money screens lean on since pass 2: list keys made from the text (not the
 * index), the heat grid's pads and arrow keys, and summaries worked out once per state and range.
 */

const day = (date: string): HeatDay => ({ date, total: 100, count: 1, level: 1 });

describe('keys for lines of text', () => {
  it('gives the same text a different key each time it repeats', () => {
    const lines = keyedLines(['Ana', 'Ben', 'Ana']);
    expect(lines.map((l) => l.text)).toEqual(['Ana', 'Ben', 'Ana']);
    expect(new Set(lines.map((l) => l.key)).size).toBe(3);
  });

  it('keeps the key of a line when a line after it goes', () => {
    const [first] = keyedLines(['Ana', 'Ben']);
    const [again] = keyedLines(['Ana']);
    expect(again?.key).toBe(first?.key);
  });
});

describe('heat grid cells', () => {
  it('dates the pads of a week from the days in it', () => {
    const cells = weekCells([null, null, day('2025-09-03'), day('2025-09-04'), null, null, null]);
    expect(cells.map((c) => c.date)).toEqual([
      '2025-09-01',
      '2025-09-02',
      '2025-09-03',
      '2025-09-04',
      '2025-09-05',
      '2025-09-06',
      '2025-09-07',
    ]);
    expect(cells.map((c) => c.day === null)).toEqual([true, true, false, false, true, true, true]);
  });

  it('moves a day or a week with the arrows, and to the ends with Home and End', () => {
    const days = Array.from({ length: 14 }, (_, i) =>
      day(`2025-09-${String(i + 1).padStart(2, '0')}`),
    );
    const from = days[7];
    expect(from).toBeDefined();
    if (from === undefined) return;
    expect(heatMove(days, from, 'ArrowRight')?.date).toBe('2025-09-09');
    expect(heatMove(days, from, 'ArrowLeft')?.date).toBe('2025-09-07');
    expect(heatMove(days, from, 'ArrowUp')?.date).toBe('2025-09-01');
    expect(heatMove(days, from, 'ArrowDown')).toBeUndefined();
    expect(heatMove(days, from, 'Home')?.date).toBe('2025-09-01');
    expect(heatMove(days, from, 'End')?.date).toBe('2025-09-14');
    expect(heatMove(days, from, 'a')).toBeNull();
  });
});

describe('summaries per state', () => {
  it('works a summary out once for a state and a range, and again for a new range or state', () => {
    const state = emptyState('g1');
    const range = { from: '2025-09-01', to: '2025-09-30' };
    const first = summaryOf(everyExpense(state), range);
    expect(summaryOf(everyExpense(state), { ...range })).toBe(first);
    expect(summaryOf(everyExpense(state), { from: null, to: null })).not.toBe(first);
    expect(summaryOf(everyExpense(emptyState('g1')), range)).not.toBe(first);
    expect(first.count).toBe(0);
  });
});
