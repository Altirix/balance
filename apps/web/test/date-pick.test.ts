import { describe, expect, it } from 'vitest';
import { daysAgo, lastUsedDay } from '../src/features/expenses/date-chips';
import {
  dateOperatorOf,
  isHalf,
  isInside,
  monthWeeks,
  movedMonth,
  pickOfPreset,
  presetsOf,
  rangeOutside,
  presetSpan,
  tapDay,
  withMode,
  type DatePick,
} from '../src/features/expenses/query';

const TODAY = '2026-06-10';
const empty: DatePick = { mode: 'range', from: null, to: null };

describe('the Date sheet model', () => {
  it('writes days short when they read back the same, else with the year', () => {
    const day = (from: string) => dateOperatorOf({ mode: 'day', from, to: from }, TODAY);
    expect(day('2026-06-03')).toBe('date:3jun');
    expect(day('2025-06-03')).toBe('date:3jun2025');
    // 20 June 2026 is after today: "20jun" would read as 2025.
    expect(day('2026-06-20')).toBe('date:20jun2026');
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
    const weeks = monthWeeks('2026-06');
    expect(weeks[0]?.[0]).toBe('2026-06-01');
    expect(weeks).toHaveLength(5);
    expect(weeks[4]?.slice(0, 2)).toEqual(['2026-06-29', '2026-06-30']);
  });

  it('fills the first and last weeks with the days of the months around', () => {
    const weeks = monthWeeks('2026-07');
    expect(weeks[0]?.slice(0, 3)).toEqual(['2026-06-29', '2026-06-30', '2026-07-01']);
    expect(weeks.at(-1)?.at(-1)).toBe('2026-08-02');
    expect(weeks.flat().filter((day) => day.startsWith('2026-07'))).toHaveLength(31);
  });

  it('moves the month shown across a year', () => {
    expect(movedMonth('2026-12', 1)).toBe('2027-01');
    expect(movedMonth('2026-01', -1)).toBe('2025-12');
  });

  it('offers Today and Yesterday in Day mode, and keeps Day on a quick pick', () => {
    expect(presetsOf('day')).toEqual(['today', 'yesterday']);
    expect(presetsOf('range')).toContain('month');
    expect(pickOfPreset('yesterday', 'day', TODAY)).toEqual({
      mode: 'day',
      from: '2026-06-09',
      to: '2026-06-09',
    });
    expect(pickOfPreset('month', 'after', TODAY).mode).toBe('range');
  });

  it('shades the days after an After day and before a Before day', () => {
    const after: DatePick = { mode: 'after', from: '2026-06-03', to: '2026-06-03' };
    expect(isInside(after, '2026-06-04')).toBe(true);
    expect(isInside(after, '2026-06-03')).toBe(false);
    expect(isInside({ ...after, mode: 'before' }, '2026-06-02')).toBe(true);
    expect(isHalf({ mode: 'range', from: '2026-06-03', to: null })).toBe(true);
  });

  it('says where a range starts or ends outside the month shown', () => {
    const pick: DatePick = { mode: 'range', from: '2026-05-28', to: '2026-06-03' };
    expect(rangeOutside(pick, '2026-06')).toEqual({ startsBefore: '2026-05-28', endsAfter: null });
    expect(rangeOutside(pick, '2026-05')).toEqual({ startsBefore: null, endsAfter: '2026-06-03' });
    expect(rangeOutside(pick, '2026-07')).toEqual({ startsBefore: null, endsAfter: null });
  });
});

describe('the form Date sheet quick picks', () => {
  it('offers the newest expense date before yesterday', () => {
    const dates = ['2026-06-10', '2026-06-09', '2026-06-04', '2026-06-06', '2026-06-20'];
    expect(lastUsedDay(dates, TODAY)).toBe('2026-06-06');
    expect(lastUsedDay(['2026-06-10'], TODAY)).toBeNull();
    expect(daysAgo('2026-06-02', TODAY)).toBe(8);
    expect(daysAgo('2026-06-11', TODAY)).toBe(-1);
  });
});
