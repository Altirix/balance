import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { en } from '../src/i18n/en';
import { seedBalancesGroup } from './balances-seed';
import { resetAll } from './helpers';

const s = en.pay.screen;

/** Ana paid 120.00 for the flat, shared by three. Ben (this device) owes Ana 40.00. */
function seed(me = 'Ben') {
  return seedBalancesGroup({
    names: ['Ana', 'Ben', 'Chloe'],
    me,
    expenses: [
      {
        title: 'Groceries',
        payers: { Ana: 12000 },
        shares: { Ana: 4000, Ben: 4000, Chloe: 4000 },
      },
    ],
    handles: {
      Ana: [{ provider: 'monzo', value: 'anna-lee' }],
      Ben: [{ provider: 'monzo', value: 'ben' }],
    },
  });
}

function renderAt(path: string) {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

beforeEach(resetAll);
afterEach(resetAll);

describe('Pay opens only for what this device owes (UI-7)', () => {
  it('opens for a transfer this device member owes', async () => {
    const { ids } = await seed();
    renderAt(`/group/pay?from=${ids.Ben}&to=${ids.Ana}`);
    expect(await screen.findByRole('link', { name: s.open(en.pay.providers.monzo) })).toBeVisible();
  });

  it('does not open as another member paying, from a link someone sent', async () => {
    const { ids } = await seed('Ana');
    // Ben sends Ana a link that makes her the payer of nothing she owes.
    renderAt(`/group/pay?from=${ids.Ana}&to=${ids.Ben}`);
    expect(await screen.findByText(s.noTransfer)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Pay with / })).not.toBeInTheDocument();
  });

  it('does not open for another member as the payer', async () => {
    const { ids } = await seed();
    renderAt(`/group/pay?from=${ids.Chloe}&to=${ids.Ana}`);
    expect(await screen.findByText(s.noTransfer)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.common.markAsPaid })).not.toBeInTheDocument();
  });

  it('does not open for a member this device owes nothing', async () => {
    const { ids } = await seed();
    renderAt(`/group/pay?from=${ids.Ben}&to=${ids.Chloe}`);
    expect(await screen.findByText(s.noTransfer)).toBeInTheDocument();
  });
});
