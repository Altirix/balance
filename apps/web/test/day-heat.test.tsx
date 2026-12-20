import { formatDayLong } from '../src/group/format';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LONG_PRESS_MS } from '../src/components/useLongPress';
import { HEAT_MAX_WEEKS, heatModel } from '../src/features/summary';
import { en } from '../src/i18n/en';
import { DayHeat } from '../src/screens/summary/DayHeat';

const s = en.summary;

/** June 2026: the 1st is a Monday. A short trip, 2 to 4 June, in minor units. */
const TRIP = [
  { date: '2026-06-02', total: 7240, count: 3 },
  { date: '2026-06-03', total: 3850, count: 2 },
  { date: '2026-06-04', total: 14800, count: 4 },
];
const JUNE = { from: '2026-06-01', to: '2026-06-30' };

describe('heat model', () => {
  it('lays a month out in weeks that start on Monday', () => {
    const model = heatModel(TRIP, JUNE);
    expect(model).not.toBeNull();
    const weeks = model?.weeks ?? [];
    expect(weeks).toHaveLength(5);
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(weeks[0]?.[0]?.date).toBe('2026-06-01');
    // 30 June is a Tuesday: the rest of that week is padding.
    expect(weeks[4]?.slice(2)).toEqual([null, null, null, null, null]);
    expect(model?.peak.date).toBe('2026-06-04');
    expect(model?.capped).toBe(false);
  });

  it('gives the peak level 4, quiet days lower levels, and empty days 0', () => {
    const days = heatModel(TRIP, JUNE)?.weeks.flat() ?? [];
    const level = (date: string) => days.find((d) => d?.date === date)?.level;
    expect(level('2026-06-04')).toBe(4);
    expect(level('2026-06-02')).toBe(2);
    expect(level('2026-06-03')).toBe(2);
    expect(level('2026-06-05')).toBe(0);
  });

  it('stops the current month at the Sunday of this week', () => {
    const weeks = heatModel(TRIP, JUNE, '2026-06-03')?.weeks ?? [];
    expect(weeks).toHaveLength(1);
    expect(weeks[0]?.[6]?.date).toBe('2026-06-07');
  });

  it('pads an open range to whole weeks around the spending', () => {
    const weeks = heatModel(TRIP, { from: null, to: null })?.weeks ?? [];
    expect(weeks).toHaveLength(1);
    expect(weeks[0]?.[0]).toBeNull();
    expect(weeks[0]?.[1]?.date).toBe('2026-06-02');
  });

  it('keeps the last weeks of a long range', () => {
    const model = heatModel(TRIP, { from: '2026-01-01', to: '2026-12-31' });
    expect(model?.capped).toBe(true);
    expect(model?.weeks).toHaveLength(HEAT_MAX_WEEKS);
    const last = model?.weeks[HEAT_MAX_WEEKS - 1] ?? [];
    expect(last.some((d) => d?.date === '2026-06-04')).toBe(true);
  });

  it('has no grid when refunds cancel the spending', () => {
    expect(heatModel([{ date: '2026-06-02', total: -500, count: 1 }], JUNE)).toBeNull();
    expect(heatModel([], JUNE)).toBeNull();
  });
});

describe('day heat grid', () => {
  it('names each day with its amount and count, and reads out the chosen day', async () => {
    render(<DayHeat byDay={TRIP} range={JUNE} currency="EUR" />);
    expect(screen.getByRole('group', { name: s.dayGrid })).toBeInTheDocument();
    const peak = screen.getByRole('button', { name: 'Thu 4 June, €\u202f148.00, 4 expenses' });
    expect(peak).toHaveAttribute('aria-pressed', 'true');
    expect(peak).toHaveAttribute('tabindex', '0');
    expect(screen.getByText('Thu 4 Jun · € 148.00 · 4 expenses')).toBeInTheDocument();
    expect(screen.getByText('peak: Thu 4, € 148')).toBeInTheDocument();

    const empty = screen.getByRole('button', { name: `${formatDayLong('2026-06-05')}, nothing` });
    await userEvent.click(empty);
    expect(empty).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Fri 5 Jun · nothing spent')).toBeInTheDocument();
  });

  it('picks today first when the grid shows it', () => {
    render(<DayHeat byDay={TRIP} range={JUNE} currency="EUR" today="2026-06-03" />);
    expect(screen.getByRole('button', { name: /^Wed 3 June/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('moves between days with the arrow keys', async () => {
    render(<DayHeat byDay={TRIP} range={JUNE} currency="EUR" />);
    screen.getByRole('button', { name: /^Thu 4 June/ }).focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(screen.getByRole('button', { name: /^Wed 3 June/ })).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('button', { name: /^Wed 10 June/ })).toHaveFocus();
    await userEvent.keyboard('{Home}');
    expect(screen.getByRole('button', { name: /^Mon 1 June/ })).toHaveFocus();
    expect(screen.getByText('Mon 1 Jun · nothing spent')).toBeInTheDocument();
  });

  describe('opening a day', () => {
    it('says what was spent on a tapped day without leaving the grid', async () => {
      const onOpenDay = vi.fn();
      render(<DayHeat byDay={TRIP} range={JUNE} currency="EUR" onOpenDay={onOpenDay} />);

      await userEvent.click(screen.getByRole('button', { name: /^Tue 2 June/ }));

      expect(screen.getByText('Tue 2 Jun · € 72.40 · 3 expenses')).toBeInTheDocument();
      expect(onOpenDay).not.toHaveBeenCalled();
    });

    it('opens a day with spending on a double tap', async () => {
      const onOpenDay = vi.fn();
      render(<DayHeat byDay={TRIP} range={JUNE} currency="EUR" onOpenDay={onOpenDay} />);

      await userEvent.dblClick(screen.getByRole('button', { name: /^Wed 3 June/ }));

      expect(onOpenDay).toHaveBeenCalledExactlyOnceWith('2026-06-03');
    });

    it('opens a day with spending on a long press', () => {
      vi.useFakeTimers();
      try {
        const onOpenDay = vi.fn();
        render(<DayHeat byDay={TRIP} range={JUNE} currency="EUR" onOpenDay={onOpenDay} />);
        const day = screen.getByRole('button', { name: /^Tue 2 June/ });

        fireEvent.pointerDown(day);
        act(() => vi.advanceTimersByTime(LONG_PRESS_MS + 50));
        fireEvent.pointerUp(day);
        fireEvent.click(day);

        expect(onOpenDay).toHaveBeenCalledExactlyOnceWith('2026-06-02');
      } finally {
        vi.useRealTimers();
      }
    });

    it('opens the focused day with Enter', async () => {
      const onOpenDay = vi.fn();
      render(<DayHeat byDay={TRIP} range={JUNE} currency="EUR" onOpenDay={onOpenDay} />);

      screen.getByRole('button', { name: /^Thu 4 June/ }).focus();
      await userEvent.keyboard('{Enter}');

      expect(onOpenDay).toHaveBeenCalledExactlyOnceWith('2026-06-04');
    });

    it('stays on the grid when a day with nothing spent is double tapped', async () => {
      const onOpenDay = vi.fn();
      render(<DayHeat byDay={TRIP} range={JUNE} currency="EUR" onOpenDay={onOpenDay} />);

      await userEvent.dblClick(screen.getByRole('button', { name: /^Fri 5 June/ }));

      expect(onOpenDay).not.toHaveBeenCalled();
      expect(screen.getByText('Fri 5 Jun · nothing spent')).toBeInTheDocument();
    });

    it('does not open on two single taps on different days', async () => {
      const onOpenDay = vi.fn();
      render(<DayHeat byDay={TRIP} range={JUNE} currency="EUR" onOpenDay={onOpenDay} />);

      await userEvent.click(screen.getByRole('button', { name: /^Tue 2 June/ }));
      await userEvent.click(screen.getByRole('button', { name: /^Wed 3 June/ }));

      expect(onOpenDay).not.toHaveBeenCalled();
    });
  });
});
