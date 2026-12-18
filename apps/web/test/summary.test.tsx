import { categoryById, newId } from '@balance/schema';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { formatDayShort, formatMonth, formatPercent, rangeFor } from '../src/features/summary';
import { longDay } from '../src/screens/expenses/MonthCalendar';
import { dateInZone } from '../src/group/events';
import { en } from '../src/i18n/en';
import { seedBalancesGroup, type SeedOptions } from './balances-seed';
import { resetAll } from './helpers';
import { findHeroAmount } from './hero-support';

const s = en.summary;

function renderSummary() {
  const router = createMemoryRouter(routes, { initialEntries: ['/summaries'] });
  render(<App router={router} />);
  return router;
}

const TODAY = dateInZone('Europe/London');

/** First day of the month before today's month. */
function lastMonthDate(): string {
  const [y, m] = TODAY.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 2, 10)).toISOString().slice(0, 10);
}

const PETS = newId();
const TRIPS = newId();

/** Ana paid 90.00 (Pets), Ben paid 30.00 (Trips) this month, and 50.00 last month. */
const GROUP: SeedOptions = {
  names: ['Ana', 'Ben'],
  categories: [
    { id: PETS, name: 'Pets', icon: '🐶' },
    { id: TRIPS, name: 'Trips', icon: '🚌' },
  ],
  expenses: [
    {
      title: 'Vet',
      date: TODAY,
      categoryId: PETS,
      payers: { Ana: 9000 },
      shares: { Ana: 4500, Ben: 4500 },
    },
    {
      title: 'Bus',
      date: TODAY,
      categoryId: TRIPS,
      payers: { Ben: 3000 },
      shares: { Ana: 1000, Ben: 2000 },
    },
    {
      title: 'Old',
      date: lastMonthDate(),
      payers: { Ana: 5000 },
      shares: { Ana: 5000 },
    },
  ],
};

beforeEach(resetAll);
afterEach(resetAll);

describe('summary helpers', () => {
  it('computes ranges in the group calendar', () => {
    const none = { from: '', to: '' };
    expect(rangeFor('thisMonth', '2026-02-10', none)).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    });
    expect(rangeFor('lastMonth', '2026-01-10', none)).toEqual({
      from: '2025-12-01',
      to: '2025-12-31',
    });
    expect(rangeFor('thisYear', '2024-06-01', none)).toEqual({
      from: '2024-01-01',
      to: '2024-12-31',
    });
    expect(rangeFor('all', '2024-06-01', none)).toEqual({ from: null, to: null });
    expect(rangeFor('custom', '2024-06-01', { from: '2024-01-02', to: '' })).toEqual({
      from: '2024-01-02',
      to: null,
    });
  });

  it('formats percents with integers', () => {
    expect(formatPercent(10000)).toBe('100.00%');
    expect(formatPercent(5)).toBe('0.05%');
    expect(formatPercent(8182)).toBe('81.82%');
  });
});

describe('summary screen', () => {
  it('shows the empty state and moves to this year', async () => {
    await seedBalancesGroup({
      names: ['Ana', 'Ben'],
      expenses: [
        { title: 'Old', date: lastMonthDate(), payers: { Ana: 5000 }, shares: { Ana: 5000 } },
      ],
    });
    renderSummary();
    expect(await screen.findByText(s.emptyTitle)).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: s.emptyThisYear }));
    expect(screen.getByRole('button', { name: s.ranges.thisYear })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('shows the empty state for a group with no expenses', async () => {
    await seedBalancesGroup({ names: ['Ana', 'Ben'] });
    renderSummary();
    expect(await screen.findByText(s.emptyTitle)).toBeInTheDocument();
  });

  it('shows the total, category bars and member rows for this month (board Summaries)', async () => {
    await seedBalancesGroup(GROUP);
    renderSummary();
    expect(await findHeroAmount('£ 120.00')).toBeInTheDocument();
    expect(screen.getByText(s.spentTogether)).toBeVisible();
    expect(screen.getByText(/^2 expenses over 1 day,/)).toHaveTextContent(
      '2 expenses over 1 day, £ 120 a day',
    );

    const categories = within(screen.getByRole('region', { name: s.byCategory })).getAllByRole(
      'listitem',
    );
    expect(categories).toHaveLength(2);
    expect(categories[0]).toHaveTextContent('Pets£ 90.0075%');
    expect(categories[1]).toHaveTextContent('Trips£ 30.0025%');
    // The largest category fills its bar; the others are measured against it.
    const bars = categories.map((li) =>
      within(li).getByRole('meter', { hidden: true }).getAttribute('value'),
    );
    expect(bars).toEqual(['100', '33.33333333333333']);
    // Colours come from tokens: the CSP blocks style attributes (a DOM check: no user sees it).
    expect(document.querySelector('[style]')).toBeNull();
    expect(screen.getByRole('region', { name: s.byDay })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: s.byMonth })).not.toBeInTheDocument();

    const members = screen.getByRole('table', { name: s.memberTable });
    expect(within(members).getByRole('row', { name: /Ana/ })).toHaveTextContent(
      'paid £ 90.00£ 55.00',
    );
    expect(within(members).getByRole('row', { name: /Ben/ })).toHaveTextContent(
      'paid £ 30.00£ 65.00',
    );
  });

  it('switches to all time and lists every month in By month', async () => {
    await seedBalancesGroup(GROUP);
    renderSummary();
    await findHeroAmount('£ 120.00');
    await userEvent.click(screen.getByRole('button', { name: s.ranges.all }));
    expect(await findHeroAmount('£ 170.00')).toBeInTheDocument();
    const months = within(screen.getByRole('region', { name: s.byMonth })).getAllByRole('listitem');
    expect(months).toHaveLength(2);
    expect(months[1]).toHaveTextContent('£ 120');
    expect(screen.queryByRole('region', { name: s.byDay })).not.toBeInTheDocument();
    const percents = within(screen.getByRole('region', { name: s.byCategory }))
      .getAllByRole('listitem')
      .map((li) => parseFloat(within(li).getByText(/^\d+(\.\d+)?%$/).textContent ?? ''));
    // Whole numbers: each is within one point of its exact share, so the sum is within one per row.
    expect(percents.every(Number.isInteger)).toBe(true);
    expect(Math.abs(percents.reduce((x, y) => x + y, 0) - 100)).toBeLessThanOrEqual(
      percents.length,
    );
  });

  it('opens a month from By month and goes back (gap 86, board SummaryMonthOpened)', async () => {
    await seedBalancesGroup(GROUP);
    renderSummary();
    await findHeroAmount('£ 120.00');
    await userEvent.click(screen.getByRole('button', { name: s.ranges.all }));
    await findHeroAmount('£ 170.00');
    const month = formatMonth(lastMonthDate().slice(0, 7));
    await userEvent.click(screen.getByRole('button', { name: s.openMonth(month, '£\u202f50') }));
    expect(await findHeroAmount('£ 50.00')).toBeInTheDocument();
    expect(screen.getByText(month, { selector: '.summary__period' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: s.byDay })).toBeInTheDocument();
    // A breadcrumb replaces the period control (gap 98): × All time › the month.
    expect(screen.queryByRole('group', { name: s.rangeLabel })).toBeNull();
    const crumbs = screen.getByRole('navigation', { name: s.crumbs });
    expect(within(crumbs).getByText(month.slice(0, 3))).toHaveAttribute('aria-current', 'page');
    await userEvent.click(within(crumbs).getByRole('button', { name: s.backTo(s.ranges.allTime) }));
    expect(await findHeroAmount('£ 170.00')).toBeInTheDocument();
    const periods = screen.getByRole('group', { name: s.rangeLabel });
    expect(within(periods).getByRole('button', { name: s.ranges.all })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('opens a week, then a day, and goes back (gap 95, boards SummaryWeekOpened, SummaryDayOpened)', async () => {
    await seedBalancesGroup(GROUP);
    renderSummary();
    await findHeroAmount('£ 120.00');
    await userEvent.click(screen.getByRole('button', { name: /^Week of .*£\u202f120/ }));
    const week = screen.getByText(/ – /, { selector: '.summary__period' }).textContent ?? '';
    expect(screen.queryByRole('region', { name: s.byDay })).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: /£\u202f120.00\. Show its expenses$/ }),
    );
    const card = await screen.findByRole('region', { name: en.common.expenses });
    expect(within(card).getByText('Vet')).toBeInTheDocument();
    expect(within(card).getByText('Bus')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: /See in Expenses/ })).toHaveAttribute(
      'href',
      '/expenses',
    );
    expect(screen.queryByRole('region', { name: s.byCategory })).not.toBeInTheDocument();
    // The path is how you got here: × Jun › the week › the day (gap 98).
    const crumbs = screen.getByRole('navigation', { name: s.crumbs });
    const steps = within(crumbs)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(steps).toHaveLength(3);
    expect(steps[1]).toBe(week.replace(/ \d{4}$/, ''));
    await userEvent.click(within(crumbs).getByRole('button', { name: s.backTo(steps[1] ?? '') }));
    expect(await screen.findByText(week, { selector: '.summary__period' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: s.crumbsClose }));
    expect(await screen.findByRole('group', { name: s.rangeLabel })).toBeInTheDocument();
  });

  it('opens on a view another screen asks for (wide Balances, board Desktop)', async () => {
    await seedBalancesGroup(GROUP);
    const router = createMemoryRouter(routes, {
      initialEntries: [{ pathname: '/summaries', state: { open: { kind: 'day', date: TODAY } } }],
    });
    render(<App router={router} />);
    const card = await screen.findByRole('region', { name: en.common.expenses });
    expect(within(card).getByText('Vet')).toBeInTheDocument();
    // × goes back to this month, the view under the one asked for.
    await userEvent.click(screen.getByRole('button', { name: s.crumbsClose }));
    expect(await screen.findByRole('group', { name: s.rangeLabel })).toBeInTheDocument();
  });

  it('shows a custom range from the 1st of this month to today (gap 95, board SummaryCustom)', async () => {
    await seedBalancesGroup(GROUP);
    renderSummary();
    await findHeroAmount('£ 120.00');
    await userEvent.click(screen.getByRole('button', { name: s.ranges.custom }));
    const from = screen.getByRole('button', { name: new RegExp(`^${en.common.from}`) });
    expect(from).toHaveTextContent(formatDayShort(`${TODAY.slice(0, 7)}-01`));
    expect(screen.getByRole('button', { name: new RegExp(`^${en.common.to}`) })).toHaveTextContent(
      formatDayShort(TODAY),
    );
    expect(await findHeroAmount('£ 120.00')).toBeInTheDocument();
  });

  it('picks the From day on the app date sheet, widening the range', async () => {
    await seedBalancesGroup(GROUP);
    renderSummary();
    await findHeroAmount('£ 120.00');
    await userEvent.click(screen.getByRole('button', { name: s.ranges.custom }));
    await userEvent.click(screen.getByRole('button', { name: new RegExp(`^${en.common.from}`) }));
    const sheet = await screen.findByRole('dialog', { name: en.common.from });
    await userEvent.click(
      within(sheet).getByRole('button', { name: en.search.dateSheet.previous }),
    );
    const month = within(sheet).getByRole('table');
    await userEvent.click(within(month).getByRole('button', { name: longDay(lastMonthDate()) }));
    await userEvent.click(
      within(sheet).getByRole('button', {
        name: en.expenses.form.dateSheet.use(longDay(lastMonthDate())),
      }),
    );
    expect(await findHeroAmount('£ 170.00')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('offers four periods, with the period in the header pill (gap 82)', async () => {
    await seedBalancesGroup(GROUP);
    renderSummary();
    const periods = await screen.findByRole('group', { name: s.rangeLabel });
    expect(
      within(periods)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['This month', 'This year', 'All', 'Custom']);
    await userEvent.click(within(periods).getByRole('button', { name: 'All' }));
    expect(await screen.findByText(s.ranges.allTime)).toBeVisible();
  });
});

describe('legacy category ids', () => {
  it('show the seed icon and name', async () => {
    await seedBalancesGroup({
      names: ['Ana'],
      expenses: [
        {
          title: 'Shop',
          date: TODAY,
          categoryId: categoryById('food').entityId,
          payers: { Ana: 4000 },
          shares: { Ana: 4000 },
        },
      ],
    });
    renderSummary();
    const card = await screen.findByRole('region', { name: s.byCategory });
    const row = within(card).getByRole('listitem');
    expect(row).toHaveTextContent('Food');
    expect(row.querySelector('.cat-tile svg')).not.toBeNull();
  });
});
