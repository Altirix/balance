import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router-dom';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { en } from '../src/i18n/en';
import { seedWithDan } from './expenses-support';

const items = en.sheets.items;

/**
 * Assign items on a new expense with no amount (boards AddExpenseItemsNew, ScanManual): the Items
 * tab of the split card, then "+ Add item". Ana is you; the group is Ana, Ben, Chloe and Dan.
 * Saving gives an `expense.created`.
 */
export async function openEmptyItemEditor(user = userEvent.setup()) {
  const g = await seedWithDan();
  const router = createMemoryRouter(routes, { initialEntries: ['/group/add'] });
  render(<App router={router} />);
  await user.type(await screen.findByLabelText(en.expenses.form.description), 'Pizza night');
  await user.click(screen.getByRole('tab', { name: items.tab }));
  await user.click(await screen.findByRole('button', { name: items.add }));
  await screen.findByRole('heading', { name: items.title });
  return { ...g, router };
}

/** Type an item in: "+ Add item", its name and its price. */
export async function typeItem(name: string, price: string, user = userEvent.setup()) {
  await user.click(screen.getByRole('button', { name: items.add }));
  await user.type(screen.getByLabelText(items.name), name);
  await user.type(screen.getByLabelText(items.price), price);
}

/** The person whose items a tap changes: "You" for Ana. */
export async function chooseFor(name: string, user = userEvent.setup()) {
  await user.click(screen.getByRole('button', { name: name === 'Ana' ? items.you : name }));
}

/** "+ Tax, tip or charge", one of its menu, and its amount (boards ScanManualExtras, ScanManualCharges). */
export async function addExtra(
  kind: keyof typeof items.extras,
  amount: string,
  user = userEvent.setup(),
) {
  await user.click(screen.getByRole('button', { name: `+ ${items.addExtra}` }));
  await user.click(screen.getByRole('button', { name: items.extras[kind] }));
  if (amount !== '')
    await user.type(screen.getByLabelText(items.amount(items.extras[kind])), amount);
}
