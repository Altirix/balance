import type { ReceiptScanInput } from '@balance/core';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router-dom';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { en } from '../src/i18n/en';
import { seedReceipt } from './receipt-support';

/** A receipt with one line and nothing else, to clear in the item editor. */
const ONE_LINE_SCAN: ReceiptScanInput = {
  currency: 'GBP',
  items: [{ name: 'Placeholder', quantity: 1, line_minor: 100 }],
};

/**
 * The item editor with no lines (D50). The editors offer Item only for a saved receipt, so this
 * saves a one-line receipt, opens its split on the Item tab, and removes the line. Saving gives
 * an `expense.updated` of that receipt.
 */
export async function openEmptyItemEditor(user = userEvent.setup()) {
  const g = await seedReceipt({ scan: ONE_LINE_SCAN });
  const router = createMemoryRouter(routes, { initialEntries: [`/expenses/${g.expenseId}/edit`] });
  render(<App router={router} />);
  const e = en.expenses;
  await user.click(await screen.findByRole('button', { name: e.form.splitEditLabel }));
  await user.click(await screen.findByRole('button', { name: e.items.edit('Placeholder') }));
  await user.click(screen.getByRole('button', { name: e.items.remove('Placeholder') }));
  return { ...g, router };
}
