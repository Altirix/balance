import { describe, expect, it } from 'vitest';
import {
  dateOperatorOf,
  dateWord,
  monthWeeks,
  presetSpan,
  tapDay,
  withMode,
  type DatePick,
} from '../src/features/expenses/query/date-pick';

const TODAY = '2026-06-10';
const empty: DatePick = { mode: 'range', from: null, to: null };

describe('the Date sheet model', () => {
  it('writes days short when they read back the same, else with the year', () => {
    expect(dateWord('2026-06-03', TODAY)).toBe('3jun');
    expect(dateWord('2025-06-03', TODAY)).toBe('3jun2025');
    // 20 June 2026 is after today: "20jun" would read as 2025.
    expect(dateWord('2026-06-20', TODAY)).toBe('20jun2026');
  });

  it('takes a range in two taps and starts again on a third', () => {
    const one = tapDay(empty, '2026-06-07');
    expect(one).toEqual({ mode: 'range', from: '2026-06-07', to: null });
    expect(dateOperatorOf(one, TODAY)).toBe('');
    const two = tapDay(one, '2026-06-03');
    expect(dateOperatorOf(two, TODAY)).toBe('date:3jun..7jun');
    expect(tapDay(two, '2026-06-05')).toEqual({ mode: 'range', from: '2026-06-05', to: null });
  });

  it('writes Day, After and Before from one tap', () => {
    const day = tapDay(withMode(empty, 'day'), '2026-06-03');
    expect(dateOperatorOf(day, TODAY)).toBe('date:3jun');
    expect(dateOperatorOf(withMode(day, 'after'), TODAY)).toBe('after:3jun');
    expect(dateOperatorOf(withMode(day, 'before'), TODAY)).toBe('before:3jun');
  });

  it('knows the preset spans, the week from Monday', () => {
    expect(presetSpan('week', TODAY)).toEqual({ from: '2026-06-08', to: '2026-06-14' });
    expect(presetSpan('lastMonth', '2026-01-15')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(presetSpan('month', TODAY)).toEqual({ from: '2026-06-01', to: '2026-06-30' });
  });

  it('lays a month out in weeks from Monday', () => {
    const weeks = monthWeeks(2026, 6);
    expect(weeks[0]?.[0]).toBe('2026-06-01');
    expect(weeks).toHaveLength(5);
    expect(weeks[4]?.slice(0, 2)).toEqual(['2026-06-29', '2026-06-30']);
  });
});
