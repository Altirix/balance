import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router-dom';
import { emptyState, type CategorySpend, type ProjectionState } from '@balance/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { addExpense } from '../src/features/expenses/actions';
import { buildExpensePayload, newExpenseDraft } from '../src/features/expenses/expense-draft';
import {
  parseSearch,
  queryContextOf,
  queryDocs,
  queryMatcher,
} from '../src/features/expenses/query';
import type { ExpenseRow } from '../src/features/expenses/view';
import { en } from '../src/i18n/en';
import { groupByDay } from '../src/screens/activity/days';
import { donutSlices, formatWholePercent } from '../src/screens/summary/donut';
import {
  PAGE_SIZE,
  filterRows,
  dayLabel,
  groupByMonth,
  monthLabel,
} from '../src/screens/expenses/list-model';
import type { ActivityEntry } from '../src/features/activity';
import { resetAll } from './helpers';
import { seedWithDan } from './expenses-support';

afterEach(async () => {
  vi.restoreAllMocks();
  await resetAll();
});

const l = en.expenses.list;

function row(over: Partial<ExpenseRow>): ExpenseRow {
  return {
    id: 'x',
    title: 'Thing',
    date: '2025-11-01',
    amount: 1000,
    currency: 'GBP',
    baseAmount: 1000,
    tile: { tone: 'green', icon: { kind: 'line', key: 'tag' } },
    baseCurrency: 'GBP',
    provisional: false,
    refund: false,
    payerNames: ['Ana'],
    payerIds: ['ana'],
    categoryId: 'food',
    categoryParentId: null,
    yourShare: null,
    category: { icon: 'F', label: 'Food', topLabel: 'Food', subLabel: '' },
    pending: false,
    recurringBillId: null,
    openReceipt: false,
    refunded: null,
    ...over,
  };
}

describe('expense list model', () => {
  it('groups by month with integer totals over the whole month', () => {
    const all = [
      row({ id: 'a', date: '2025-12-02', baseAmount: 1010 }),
      row({ id: 'b', date: '2025-11-30', baseAmount: 20 }),
      row({ id: 'c', date: '2025-11-29', baseAmount: 5, amount: -5 }),
      row({ id: 'd', date: '2025-11-01', baseAmount: 1 }),
    ];
    const groups = groupByMonth(all.slice(0, 2), all);
    expect(groups.map((g) => g.key)).toEqual(['2025-12', '2025-11']);
    // The second month is cut after one row but its total and count cover all three rows.
    expect(groups[1]).toMatchObject({ total: 26, count: 3 });
    expect(groups[1]?.rows).toHaveLength(1);
    expect(monthLabel('2025-12')).toBe('December 2025');
  });

  it('splits each month by day, with day totals over the whole day and gaps marked', () => {
    const all = [
      row({ id: 'a', date: '2026-12-08', baseAmount: 9640 }),
      row({ id: 'b', date: '2026-12-08', baseAmount: 4780 }),
      row({ id: 'c', date: '2026-12-07', baseAmount: 3250 }),
      row({ id: 'd', date: '2026-12-04', baseAmount: 1090 }),
      row({ id: 'e', date: '2026-12-04', baseAmount: -90 }),
      row({ id: 'f', date: '2026-11-30', baseAmount: 1 }),
    ];
    const [dec, nov] = groupByMonth(all.slice(0, 4), all);
    expect(dec?.days.map((d) => [d.date, d.total, d.gapBefore])).toEqual([
      ['2026-12-08', 14420, false],
      ['2026-12-07', 3250, false],
      // Cut after one row by "Show more", but the total covers the whole day.
      ['2026-12-04', 1000, true],
    ]);
    expect(dec?.days[0]?.rows.map((r) => r.id)).toEqual(['a', 'b']);
    // The step from 4 Dec to 30 Nov is a new month, not a gap.
    expect(nov).toBeUndefined();
    const all2 = groupByMonth(all, all);
    expect(all2[1]?.days[0]).toMatchObject({ date: '2026-11-30', gapBefore: false });
    expect(dayLabel('2026-12-08')).toBe('Tue 8 Dec');
    expect(dayLabel('nope')).toBe('nope');
  });

  it('filters by text and by operators that combine', () => {
    const rows = [
      row({ id: '1', title: 'Pizza', payerIds: ['ben'], payerNames: ['Ben'], yourShare: 500 }),
      row({ id: '2', title: 'Taxi', categoryId: 'transport', payerIds: ['ana'] }),
      row({ id: '3', title: 'Beer', payerIds: ['chloe'], payerNames: ['Chloe'] }),
    ];
    const state = {
      ...emptyState('g'),
      members: {
        ana: { id: 'ana', data: { name: 'Ana' } },
        ben: { id: 'ben', data: { name: 'Ben' } },
        chloe: { id: 'chloe', data: { name: 'Chloe' } },
      },
    } as unknown as ProjectionState;
    const docs = queryDocs(state, rows);
    const ctx = queryContextOf(state, 'ana', '2025-12-01');
    const f = (query: string) =>
      filterRows(rows, queryMatcher(docs, parseSearch(query, ctx))).map((r) => r.id);
    expect(f(' piz')).toEqual(['1']);
    expect(f('chloe')).toEqual(['3']);
    expect(f('paid:ben')).toEqual(['1']);
    expect(f('paid:me OR paid:ben')).toEqual(['1', '2']);
    expect(f('taxi paid:me')).toEqual(['2']);
    expect(f('taxi paid:ben')).toEqual([]);
  });
});

async function seedMany(count: number) {
  const g = await seedWithDan();
  const ids = [g.ana, g.ben, g.chloe];
  for (let i = 0; i < count; i += 1) {
    const month = String(1 + (i % 4)).padStart(2, '0');
    const day = String(1 + Math.floor(i / 4) / 1).padStart(2, '0');
    const draft = {
      ...newExpenseDraft({ date: `2025-${month}-${day}`, payerId: g.ben, participantIds: ids }),
      title: `Item ${String(i).padStart(3, '0')}`,
      amount: '10.00',
    };
    await addExpense(
      { groupId: g.groupId, memberId: g.ana },
      buildExpensePayload(draft, { currency: 'GBP', groupMemberIds: [...ids, g.dan] }),
    );
  }
  return g;
}

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

describe('expenses list screen', () => {
  it('shows the first 50, groups by month, filters, and adds more', async () => {
    await seedMany(PAGE_SIZE + 5);
    renderAt('/expenses');
    const first = await screen.findAllByRole('link', { name: /^Item \d+, £10.00/ });
    expect(first[0]).toBeVisible();
    expect(document.querySelectorAll('.expense-row')).toHaveLength(PAGE_SIZE);

    // Month heads with the total of the whole month, not only of the rows that show.
    const heads = document.querySelectorAll('.expense-month__head');
    expect(heads.length).toBeGreaterThan(1);
    const totals = [...heads].map((h) => h.querySelector('.expense-month__total')?.textContent);
    expect(totals.every((x) => /^£\d/.test(x ?? ''))).toBe(true);

    const showMore = screen.getByRole('button', { name: l.showMore(PAGE_SIZE, PAGE_SIZE + 5) });
    await userEvent.click(showMore);
    expect(document.querySelectorAll('.expense-row')).toHaveLength(PAGE_SIZE + 5);
    expect(screen.queryByRole('button', { name: /Show more expenses/ })).toBeNull();

    await userEvent.type(screen.getByRole('searchbox', { name: l.search }), 'Item 007');
    expect(await screen.findByText(l.resultLine(1, '£10.00'))).toBeVisible();
    expect(document.querySelectorAll('.expense-row')).toHaveLength(1);

    await userEvent.clear(screen.getByRole('searchbox', { name: l.search }));
    await userEvent.type(screen.getByRole('searchbox', { name: l.search }), 'nothing like it');
    await screen.findByText(en.search.empty.noText('nothing like it'));
    await userEvent.click(screen.getByRole('button', { name: en.search.empty.clear }));
    expect(screen.getByRole('searchbox', { name: l.search })).toHaveValue('');
    expect(document.querySelectorAll('.expense-row')).toHaveLength(PAGE_SIZE);

    // Mine writes @me into the field and shows as a chip with its own ×.
    await userEvent.click(screen.getByRole('searchbox', { name: l.search }));
    await userEvent.click(screen.getByRole('button', { name: en.search.panel.mine }));
    expect(screen.getByRole('searchbox', { name: l.search })).toHaveValue('@me ');
    expect(screen.getByText(l.resultLine(PAGE_SIZE + 5, '£550.00'))).toBeVisible();
    const chips = screen.getByRole('group', { name: en.search.panel.activeRow });
    await userEvent.click(
      within(chips).getByRole('button', { name: en.search.panel.removeFilter('Mine') }),
    );
    expect(screen.getByRole('searchbox', { name: l.search })).toHaveValue('');
  }, 60_000);

  it('shows the filter row only once the search is open', async () => {
    await seedMany(3);
    renderAt('/expenses');
    await screen.findByRole('link', { name: /^Item 000/ });
    expect(screen.getByRole('searchbox', { name: l.search })).toBeVisible();
    expect(screen.queryByRole('group', { name: en.search.panel.filterRow })).toBeNull();
    const toggle = screen.getByRole('button', { name: en.search.panel.filters });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(toggle);
    expect(screen.getByRole('group', { name: en.search.panel.filterRow })).toBeVisible();
    await userEvent.click(toggle);
    expect(document.querySelectorAll('.expense-month__head')).toHaveLength(3);
    // One day head per day, and no date repeated on the rows.
    expect(document.querySelectorAll('.expense-day__head')).toHaveLength(3);
    const meta = document.querySelector('.expense-row__meta')?.textContent ?? '';
    expect(meta).not.toMatch(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b|\d{4}-\d{2}/);
  });

  it('marks skipped days with a gap line, except while searching', async () => {
    const g = await seedWithDan();
    const ids = [g.ana, g.ben];
    for (const [title, date] of [
      ['Dinner', '2025-12-08'],
      ['Taxi', '2025-12-07'],
      ['Tram', '2025-12-04'],
    ] as const) {
      const draft = {
        ...newExpenseDraft({ date, payerId: g.ben, participantIds: ids }),
        title,
        amount: '10.00',
      };
      await addExpense(
        { groupId: g.groupId, memberId: g.ana },
        buildExpensePayload(draft, { currency: 'GBP', groupMemberIds: [...ids, g.chloe, g.dan] }),
      );
    }
    renderAt('/expenses');
    await screen.findByRole('link', { name: /^Dinner/ });
    const heads = [...document.querySelectorAll('.expense-day__head')].map((h) => h.textContent);
    expect(heads).toEqual(['Mon 8 Dec£10.00', 'Sun 7 Dec£10.00', 'Thu 4 Dec£10.00']);
    const gaps = document.querySelectorAll('.day-gap');
    expect(gaps).toHaveLength(1);
    expect(gaps[0]?.nextElementSibling?.textContent).toMatch(/^Thu 4 Dec/);

    // ">=10" finds all three, so the days are still there, without the gap.
    await userEvent.type(screen.getByRole('searchbox', { name: l.search }), '>=10');
    await waitFor(() => expect(document.querySelectorAll('.day-gap')).toHaveLength(0));
    expect(screen.getByText(l.resultLine(3, '£30.00'))).toBeVisible();
    expect(document.querySelectorAll('.expense-day__head')).toHaveLength(3);
  });

  it('shows one waiting banner and a mark on each waiting row instead of a text line', async () => {
    await seedMany(2);
    renderAt('/expenses');
    expect(await screen.findByText(l.waiting(2))).toBeVisible();
    const rows = screen.getAllByRole('link', { name: /^Item/ });
    for (const r of rows) {
      expect(r).toHaveAccessibleName(new RegExp(en.expenses.common.pendingBadge));
      expect(r.querySelector('.expense-row__wait')).not.toBeNull();
      expect(r).not.toHaveTextContent(en.expenses.common.pendingBadge);
    }
  });

  it('puts the list back where it was when you return from a detail', async () => {
    await seedMany(40);
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    const router = renderAt('/expenses');
    const rows = await screen.findAllByRole('link', { name: /^Item/ });
    Object.defineProperty(window, 'scrollY', { value: 1234, configurable: true });
    fireEvent.scroll(window);
    await userEvent.click(rows[3] as HTMLElement);
    await screen.findByRole('link', { name: en.expenses.common.back });
    expect(router.state.location.pathname).toMatch(/^\/expenses\/./);

    await userEvent.click(screen.getByRole('link', { name: en.expenses.common.back }));
    await screen.findAllByRole('link', { name: /^Item/ });
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 1234));
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    vi.unstubAllGlobals();
  }, 60_000);
});

describe('summary donut', () => {
  function spend(n: number): CategorySpend[] {
    return Array.from({ length: n }, (_, i) => ({
      categoryId: `c${i}`,
      name: `Cat ${i}`,
      icon: 'x',
      color: 'red',
      total: 1000 - i,
      percent: Math.floor(10000 / n),
      count: 1,
      subcategories: [],
    }));
  }

  it('keeps the top 7 and joins the rest into Other, each slice in its own colour', () => {
    const rows = spend(22);
    const slices = donutSlices(rows, 'Other categories');
    expect(slices).toHaveLength(8);
    expect(slices.at(-1)).toMatchObject({ name: 'Other categories', other: true });
    expect(new Set(slices.map((s) => s.fill)).size).toBe(8);
    const joined = rows.slice(7).reduce((n, r) => n + r.percent, 0);
    expect(slices.at(-1)?.percent).toBe(joined);
    expect(slices.reduce((n, s) => n + s.percent, 0)).toBe(rows.reduce((n, r) => n + r.percent, 0));
  });

  it('shows every category when there are 8 or fewer', () => {
    expect(donutSlices(spend(8), 'Other categories')).toHaveLength(8);
    expect(donutSlices(spend(3), 'Other categories').some((s) => s.other)).toBe(false);
  });

  it('rounds percents to whole numbers and marks tiny shares', () => {
    expect(formatWholePercent(4550)).toBe('46%');
    expect(formatWholePercent(10000)).toBe('100%');
    expect(formatWholePercent(30)).toBe('<1%');
    expect(formatWholePercent(0)).toBe('0%');
  });
});

describe('activity days', () => {
  it('groups a newest first feed by calendar day in the group zone', () => {
    const entry = (key: string, at: string) => ({ key, at }) as unknown as ActivityEntry;
    const now = new Date('2025-11-22T12:00:00Z');
    const groups = groupByDay(
      [
        entry('a', '2025-11-22T10:00:00Z'),
        entry('b', '2025-11-22T01:00:00Z'),
        entry('c', '2025-11-21T23:00:00Z'),
        entry('d', '2025-11-10T08:00:00Z'),
      ],
      'UTC',
      now,
    );
    expect(groups.map((g) => g.label)).toEqual(['Today', 'Yesterday', 'Mon 10 Nov']);
    expect(groups.map((g) => g.entries.length)).toEqual([2, 1, 1]);
    // 11 to 20 November had nothing, so a gap line sits above 10 November.
    expect(groups.map((g) => g.gapBefore)).toEqual([false, false, true]);
    const older = groupByDay([entry('e', '2024-11-10T08:00:00Z')], 'UTC', now);
    expect(older[0]?.label).toBe('Sun 10 Nov 2024');
    // Same instants, one zone ahead: the 01:00 entry and the 23:00 one move to the next day.
    const shifted = groupByDay(
      [entry('b', '2025-11-22T01:00:00Z'), entry('c', '2025-11-21T23:00:00Z')],
      'Pacific/Auckland',
      now,
    );
    expect(shifted).toHaveLength(1);
  });
});

void within;
