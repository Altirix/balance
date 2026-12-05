import { categoryById, newId } from '@balance/schema';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { rangeFor, formatPercent } from '../src/features/summary';
import { dateInZone } from '../src/group/events';
import { en } from '../src/i18n/en';
import { seedBalancesGroup, type SeedOptions } from './balances-seed';
import { resetAll } from './helpers';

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
  it('shows the empty state and moves to the previous month', async () => {
    await seedBalancesGroup({
      names: ['Ana', 'Ben'],
      expenses: [
        { title: 'Old', date: lastMonthDate(), payers: { Ana: 5000 }, shares: { Ana: 5000 } },
      ],
    });
    renderSummary();
    expect(await screen.findByText(s.emptyTitle)).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: s.emptyPreviousMonth }));
    expect(screen.getByRole('button', { name: s.ranges.lastMonth })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(await screen.findByText('£50.00', { selector: 'p' })).toBeInTheDocument();
  });

  it('shows the empty state for a group with no expenses', async () => {
    await seedBalancesGroup({ names: ['Ana', 'Ben'] });
    renderSummary();
    expect(await screen.findByText(s.emptyTitle)).toBeInTheDocument();
  });

  it('shows charts with text tables for this month', async () => {
    await seedBalancesGroup(GROUP);
    renderSummary();
    expect(await screen.findByText('£120.00', { selector: 'p' })).toBeInTheDocument();

    const categories = screen.getByRole('table', { name: s.categoryTable });
    const rows = within(categories).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('🐶 Pets');
    expect(rows[0]).toHaveTextContent('£90.00');
    expect(rows[0]).toHaveTextContent('75%');
    expect(rows[1]).toHaveTextContent('🚌 Trips');
    expect(rows[1]).toHaveTextContent('25%');

    const charts = screen.getAllByRole('img');
    expect(charts.map((c) => c.getAttribute('aria-label'))).toEqual([s.categoryChart('£120.00')]);
    expect(screen.getByRole('group', { name: /^Spending by month, / })).toBeInTheDocument();
    // Colours are SVG attributes, because the CSP blocks style attributes.
    const arcs = charts[0]?.querySelectorAll('circle[stroke]') ?? [];
    expect(arcs).toHaveLength(2);
    expect(document.querySelector('[style]')).toBeNull();

    const members = screen.getByRole('table', { name: s.memberTable });
    expect(within(members).getByRole('row', { name: /Ana/ })).toHaveTextContent('£55.00');
    expect(within(members).getByRole('row', { name: /Ana/ })).toHaveTextContent('£90.00');
    expect(within(members).getByRole('row', { name: /Ben/ })).toHaveTextContent('£65.00');
    expect(within(members).getByRole('row', { name: /Ben/ })).toHaveTextContent('£30.00');
  });

  it('switches to all time and lists every month', async () => {
    await seedBalancesGroup(GROUP);
    renderSummary();
    await screen.findByText('£120.00', { selector: 'p' });
    await userEvent.click(screen.getByRole('button', { name: s.ranges.all }));
    expect(await screen.findByText('£170.00', { selector: 'p' })).toBeInTheDocument();
    const months = screen.getByRole('table', { name: s.monthTable, hidden: true });
    expect(within(months).getAllByRole('row', { hidden: true })).toHaveLength(3);
    const percents = within(screen.getByRole('table', { name: s.categoryTable }))
      .getAllByRole('row')
      .slice(1)
      .map((r) => Number((r.lastChild?.textContent ?? '').replace('%', '')));
    // Whole numbers: each is within one point of its exact share, so the sum is within one per row.
    expect(percents.every(Number.isInteger)).toBe(true);
    expect(Math.abs(percents.reduce((a, b) => a + b, 0) - 100)).toBeLessThanOrEqual(
      percents.length,
    );
  });

  it('asks for a valid custom range', async () => {
    await seedBalancesGroup(GROUP);
    renderSummary();
    await screen.findByText('£120.00', { selector: 'p' });
    await userEvent.click(screen.getByRole('button', { name: s.ranges.custom }));
    await userEvent.type(screen.getByLabelText(s.customFrom), '2030-05-02');
    await userEvent.type(screen.getByLabelText(s.customTo), '2030-05-01');
    expect(await screen.findByRole('alert')).toHaveTextContent(s.customBackwards);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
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
    const table = await screen.findByRole('table', { name: s.categoryTable });
    expect(within(table).getByRole('row', { name: /Food/ })).toHaveTextContent('🛒');
  });
});
