import type { ExpenseRecord } from '@balance/core';
import { render, screen, within } from '@testing-library/react';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { sharedExpenses, type BalanceView } from '../src/features/settlements/model';
import { en } from '../src/i18n/en';
import { seedBalancesGroup, type SeedOptions } from './balances-seed';
import { resetAll } from './helpers';
import { findHeroAmount } from './hero-support';

const m = en.member;

afterEach(resetAll);

function record(
  amount: number,
  base: number,
  payers: Record<string, number>,
  shares: Record<string, number>,
): ExpenseRecord {
  return {
    data: {
      amount,
      base_amount: base,
      payers: Object.entries(payers).map(([member_id, a]) => ({ member_id, amount: a })),
      shares: Object.entries(shares).map(([member_id, a]) => ({ member_id, amount: a })),
    },
  } as unknown as ExpenseRecord;
}

/** What one expense moved between two members, through the shared-expenses list. */
function movedBetween(expense: ExpenseRecord, me: string, other: string): number {
  const view = { expenses: [expense] } as unknown as BalanceView;
  return sharedExpenses(view, me, other)[0]?.between ?? 0;
}

describe('what an expense moved between two members', () => {
  it('is my share of what they paid, less their share of what I paid', () => {
    // Ines paid 72.00 for four: I owe her my 18.00.
    const show = record(7200, 7200, { ines: 7200 }, { me: 1800, ines: 1800, a: 1800, b: 1800 });
    expect(movedBetween(show, 'me', 'ines')).toBe(-1800);
    expect(movedBetween(show, 'ines', 'me')).toBe(1800);
    // I paid 38.00 for four: Ines owes me her 9.50.
    const drinks = record(3800, 3800, { me: 3800 }, { me: 950, ines: 950, a: 950, b: 950 });
    expect(movedBetween(drinks, 'me', 'ines')).toBe(950);
  });

  it('splits by what each paid when both paid, and is 0 for a member outside it', () => {
    const both = record(6000, 6000, { me: 4000, ines: 2000 }, { me: 3000, ines: 3000 });
    // Ines owes me 3000 × 4000 / 6000 = 2000; I owe her 3000 × 2000 / 6000 = 1000.
    expect(movedBetween(both, 'me', 'ines')).toBe(1000);
    expect(movedBetween(both, 'me', 'someone')).toBe(0);
  });

  it('converts with the expense rate', () => {
    // 100.00 in a foreign currency is 80.00 in the group currency.
    const trip = record(10000, 8000, { ines: 10000 }, { me: 5000, ines: 5000 });
    expect(movedBetween(trip, 'me', 'ines')).toBe(-4000);
  });
});

const GROUP: SeedOptions = {
  names: ['Ana', 'Ben', 'Chloe'],
  me: 'Ben',
  expenses: [
    { title: 'Groceries', payers: { Ana: 12000 }, shares: { Ana: 4000, Ben: 4000, Chloe: 4000 } },
    { title: 'Taxi', payers: { Ben: 3000 }, shares: { Ben: 1500, Chloe: 1500 } },
  ],
  handles: { Ana: [{ provider: 'paypal', value: 'AnaLee' }] },
};

function renderAt(path: string) {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

describe('member screen', () => {
  it('shows the balance, Pay, the transfers and the expenses shared with the member', async () => {
    const seeded = await seedBalancesGroup(GROUP);
    renderAt(`/group/member/${seeded.ids.Ana}`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Ana' })).toBeInTheDocument();
    expect(screen.getByText(m.isOwed, { exact: false })).toBeInTheDocument();
    expect(await findHeroAmount('+£ 80.00')).toBeInTheDocument();
    const pay = screen.getByRole('link', { name: en.balances.payLabel('Ana', '£\u202f25.00') });
    expect(pay).toHaveAttribute('href', `/group/pay?from=${seeded.ids.Ben}&to=${seeded.ids.Ana}`);

    const shared = screen.getByRole('region', { name: m.sharedTitle('Ana', 1) });
    const row = within(shared).getByRole('link', { name: /^Groceries/ });
    expect(row).toHaveAttribute('href', expect.stringMatching(/^\/expenses\//));
    expect(row).toHaveTextContent('\u2212£ 40.00');
    // The taxi did not involve Ana.
    expect(within(shared).queryByRole('link', { name: /^Taxi/ })).not.toBeInTheDocument();
    expect(screen.getByText(m.note)).toBeInTheDocument();
  });

  it('opens Settle up, not Pay, when the member saved no payment details (gap 70)', async () => {
    const seeded = await seedBalancesGroup({ ...GROUP, handles: {} });
    renderAt(`/group/member/${seeded.ids.Ana}`);
    await screen.findByRole('heading', { level: 1, name: 'Ana' });
    for (const link of screen.queryAllByRole('link', { name: /^Pay / })) {
      expect(link.getAttribute('href')).toMatch(/^\/group\/settle\?/);
    }
  });

  it('shows my own transfers as cards, each one link to Settle up (D47)', async () => {
    const seeded = await seedBalancesGroup(GROUP);
    renderAt(`/group/member/${seeded.ids.Ben}`);
    const section = await screen.findByRole('region', { name: m.transfersTitle });
    const items = within(section).getAllByRole('listitem');
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      const links = within(item).getAllByRole('link');
      expect(links).toHaveLength(1);
      expect(links[0]?.getAttribute('href')).toMatch(/^\/group\/settle\?from=/);
    }
  });

  it('says so for an unknown member', async () => {
    await seedBalancesGroup(GROUP);
    renderAt('/group/member/nobody');
    expect(await screen.findByText(m.notFound)).toBeInTheDocument();
  });
});
