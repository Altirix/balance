import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { en } from '../src/i18n/en';
import { seedBalancesGroup } from './balances-seed';
import { resetAll } from './helpers';

/** A window as wide as the desktop boards: every media query matches. */
function wideWindow() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

beforeEach(async () => {
  wideWindow();
  await seedBalancesGroup({
    names: ['Ana', 'Ben'],
    expenses: [{ title: 'Taxi', payers: { Ana: 2000 }, shares: { Ana: 1000, Ben: 1000 } }],
  });
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await resetAll();
});

describe('screens as panels on a wide window (boards DesktopAddExpense, DesktopExpenses)', () => {
  it('opens Add expense over Balances, and Escape closes it like Back', async () => {
    const router = renderAt('/group');
    await userEvent.click(await screen.findByRole('link', { name: en.common.addExpense }));
    const panel = await screen.findByRole('dialog', { name: en.expenses.form.titleAdd });
    expect(within(panel).getByRole('link', { name: en.common.close })).toBeInTheDocument();
    // Balances stays behind the panel, out of reach while it is open.
    expect(document.querySelector('.app-desk')).toHaveAttribute('inert');
    expect(screen.getByRole('link', { name: en.common.addExpense, hidden: true })).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/group'));
    expect(screen.queryByRole('dialog', { name: en.expenses.form.titleAdd })).toBeNull();
  });

  it('shows an expense beside the Expenses list, with no dimmed page', async () => {
    renderAt('/expenses');
    await userEvent.click(await screen.findByRole('link', { name: /^Taxi/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Taxi' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Taxi/ })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
