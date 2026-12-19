import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { emptyState, type ProjectionState } from '@balance/core';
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
import type { ExpenseRow, PaymentRow } from '../src/features/expenses/view';
import { en } from '../src/i18n/en';
import { groupByDay } from '../src/features/activity/time';
import { formatWholePercent } from '../src/features/summary/view';
import { PAGE_SIZE } from '../src/screens/expenses/ExpensesList';
import { groupDays, mergeEntries } from '../src/features/expenses/list';
import { formatDayHeading as dayLabel } from '../src/group/format';
import type { ActivityEntry } from '../src/features/activity';
import { resetAll } from './helpers';
import { seedWithDan } from './expenses-support';
import { fakeScreenWatch } from './near-view-support';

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
    tile: { tone: 'green', icon: 'tag' },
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
    estimate: false,
    openReceipt: false,
    refunded: null,
    items: null,
    ...over,
  };
}

describe('expense list model', () => {
  it('splits the list by day, with day totals over the whole day and gaps marked (gap 61)', () => {
    const all = [
      row({ id: 'a', date: '2026-12-08', baseAmount: 9640 }),
      row({ id: 'b', date: '2026-12-08', baseAmount: 4780 }),
      row({ id: 'c', date: '2026-12-07', baseAmount: 3250 }),
      row({ id: 'd', date: '2026-12-04', baseAmount: 1090 }),
      row({ id: 'e', date: '2026-12-04', baseAmount: -90 }),
      row({ id: 'f', date: '2026-11-30', baseAmount: 1 }),
    ];
    const days = groupDays(all.slice(0, 4), all);
    expect(days.map((d) => [d.date, d.total, d.gapBefore])).toEqual([
      ['2026-12-08', 14420, false],
      ['2026-12-07', 3250, false],
      // Cut after one row by "Show more", but the total covers the whole day.
      ['2026-12-04', 1000, true],
    ]);
    expect(days[0]?.rows.map((r) => r.id)).toEqual(['a', 'b']);
    // No month heads: the step from 4 Dec to 30 Nov is a gap like any other.
    expect(groupDays(all, all)[3]).toMatchObject({ date: '2026-11-30', gapBefore: true });
    expect(dayLabel('2026-12-08', '2026-12-13')).toBe('Tue 8 Dec');
    // A day of another year says its year.
    expect(dayLabel('2025-06-05', '2026-12-13')).toBe('Thu 5 Jun 2025');
    expect(dayLabel('nope', '2026-12-13')).toBe('nope');
  });

  it('puts payments between the expenses, newest first, out of the day totals', () => {
    const pay = (id: string, date: string): PaymentRow => ({
      id,
      date,
      fromId: 'ana',
      toId: 'ben',
      fromName: 'Ana',
      toName: 'Ben',
      amount: 45000,
      currency: 'GBP',
      baseAmount: 45000,
      baseCurrency: 'GBP',
      provisional: false,
      yourSide: 'paid',
      pending: false,
    });
    const expenses = [
      row({ id: '0190-c', date: '2026-12-16', baseAmount: 2490 }),
      row({ id: '0190-a', date: '2026-12-15', baseAmount: 6240 }),
    ];
    const payments = [pay('0190-b', '2026-12-16'), pay('0190-d', '2026-12-14')];
    const all = mergeEntries(expenses, payments);
    // Same day: the later entry (bigger ID) first.
    expect(all.map((e) => e.id)).toEqual(['0190-c', '0190-b', '0190-a', '0190-d']);
    const days = groupDays(all, all);
    expect(days.map((d) => [d.date, d.total, d.hasExpense])).toEqual([
      ['2026-12-16', 2490, true],
      ['2026-12-15', 6240, true],
      // A day of payments only has no total.
      ['2026-12-14', 0, false],
    ]);
    expect(l.resultLine(2, '£ 87.30', 2)).toBe('2 expenses, £ 87.30 · 2 payments');
    expect(l.resultLine(1, '£ 1.00')).toBe('1 expense, £ 1.00');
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
      rows.filter(queryMatcher(docs, parseSearch(query, ctx))).map((r) => r.id);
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

/** A day list is named by its day head: "Mon 8 Dec 2025£ 10.00". */
const DAY = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2} /;
/** The day lists of the expenses list, in screen order. */
const dayLists = () => screen.queryAllByRole('list', { name: DAY });
/** The text of each day head, in screen order. */
const dayHeads = () =>
  screen.queryAllByRole('heading', { level: 2, name: DAY }).map((h) => h.textContent ?? '');
/** Every row of every day, in screen order. */
const listRows = () => dayLists().flatMap((list) => within(list).getAllByRole('listitem'));
/** The dots of the gap line between days that are not next to each other. */
const GAP = '···';

describe('expenses list screen', () => {
  it('shows the first 50, groups by day, filters, and adds more', async () => {
    await seedMany(PAGE_SIZE + 5);
    renderAt('/expenses');
    const first = await screen.findAllByRole('link', { name: /^Item \d+, £\u202f10.00/ });
    expect(first[0]).toBeVisible();
    expect(listRows()).toHaveLength(PAGE_SIZE);

    // Day heads only (gap 61), each with its total; these days are of another year.
    const heads = dayHeads();
    expect(heads.length).toBeGreaterThan(1);
    expect(heads.every((h) => / 2025£\u202f\d/.test(h))).toBe(true);

    const showMore = screen.getByRole('button', { name: l.showMore(PAGE_SIZE, PAGE_SIZE + 5) });
    await userEvent.click(showMore);
    expect(listRows()).toHaveLength(PAGE_SIZE + 5);
    expect(screen.queryByRole('button', { name: /Show more expenses/ })).toBeNull();

    await userEvent.type(screen.getByRole('searchbox', { name: l.search }), 'Item 007');
    expect(await screen.findByText(l.resultLine(1, '£ 10.00'))).toBeVisible();
    expect(listRows()).toHaveLength(1);

    await userEvent.clear(screen.getByRole('searchbox', { name: l.search }));
    await userEvent.type(screen.getByRole('searchbox', { name: l.search }), 'nothing like it');
    await screen.findByText(en.search.empty.noText('nothing like it'));
    await userEvent.click(screen.getByRole('button', { name: en.search.empty.clear }));
    expect(screen.getByRole('searchbox', { name: l.search })).toHaveValue('');
    expect(listRows()).toHaveLength(PAGE_SIZE);

    // Mine writes @me into the field and shows as a chip with its own ×.
    await userEvent.click(screen.getByRole('searchbox', { name: l.search }));
    await userEvent.click(screen.getByRole('button', { name: en.search.panel.mine }));
    expect(screen.getByRole('searchbox', { name: l.search })).toHaveValue('@me ');
    expect(screen.getByText(l.resultLine(PAGE_SIZE + 5, '£ 550.00'))).toBeVisible();
    const chips = screen.getByRole('group', { name: en.search.panel.activeRow });
    await userEvent.click(
      within(chips).getByRole('button', { name: en.search.panel.removeFilter('Mine') }),
    );
    expect(screen.getByRole('searchbox', { name: l.search })).toHaveValue('');
  }, 60_000);

  it('loads more expenses while scrolling, before the button is reached', async () => {
    const watch = fakeScreenWatch();
    const total = PAGE_SIZE * 2 + 5;
    await seedMany(total);
    renderAt('/expenses');
    await screen.findAllByRole('link', { name: /^Item \d+, £\u202f10.00/ });
    expect(listRows()).toHaveLength(PAGE_SIZE);

    watch.scrollNear(screen.getByRole('button', { name: l.showMore(PAGE_SIZE, total) }));
    expect(listRows()).toHaveLength(PAGE_SIZE * 2);

    // The end of the list comes near again: the rest follows and the button goes.
    watch.scrollNear(screen.getByRole('button', { name: l.showMore(PAGE_SIZE * 2, total) }));
    expect(listRows()).toHaveLength(total);
    expect(screen.queryByRole('button', { name: /Show more expenses/ })).toBeNull();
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
    // One day head per day, and no date repeated on the rows.
    expect(dayHeads()).toHaveLength(3);
    const firstRow = listRows()[0]?.textContent ?? '';
    expect(firstRow).not.toMatch(
      /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b|\d{4}-\d{2}/,
    );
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
    const heads = dayHeads();
    // These days are of another year than today, so each head says its year (gap 61).
    expect(heads).toEqual([
      'Mon 8 Dec 2025£\u202f10.00',
      'Sun 7 Dec 2025£\u202f10.00',
      'Thu 4 Dec 2025£\u202f10.00',
    ]);
    // The gap line is drawn only, hidden from screen readers: find it by its dots.
    const gaps = screen.queryAllByText(GAP);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]?.parentElement?.nextElementSibling).toHaveTextContent(/^Thu 4 Dec/);

    // ">=10" finds all three, so the days are still there, without the gap.
    await userEvent.type(screen.getByRole('searchbox', { name: l.search }), '>=10');
    await waitFor(() => expect(screen.queryAllByText(GAP)).toHaveLength(0));
    expect(screen.getByText(l.resultLine(3, '£ 30.00'))).toBeVisible();
    expect(dayHeads()).toHaveLength(3);
  });

  it('marks each waiting row and leaves the count to the sync pill, with no banner', async () => {
    await seedMany(2);
    renderAt('/expenses');
    const rows = await screen.findAllByRole('link', { name: /^Item/ });
    expect(screen.queryByText(/changes? waiting/)).toBeNull();
    for (const r of rows) {
      expect(r).toHaveAccessibleName(new RegExp(en.expenses.common.pendingBadge));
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
    await screen.findByRole('link', { name: en.common.back });
    expect(router.state.location.pathname).toMatch(/^\/expenses\/./);

    await userEvent.click(screen.getByRole('link', { name: en.common.back }));
    await screen.findAllByRole('link', { name: /^Item/ });
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 1234));
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    vi.unstubAllGlobals();
  }, 60_000);
});

describe('summary percents', () => {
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
