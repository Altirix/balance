import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { en } from '../src/i18n/en';
import { world } from './world';

const items = en.sheets.items;

/**
 * Assign items on a new expense with no amount (boards AddExpenseItemsNew, ScanManual): the Items
 * tab of the split card, then "+ Add item". Ana is you; the group is Ana, Ben, Chloe and Dan.
 * Saving gives an `expense.created`.
 */
export async function openEmptyItemEditor(user = userEvent.setup()) {
  const g = await world().member('Dan', { joined: '2025-10-15' }).save();
  const router = createMemoryRouter(routes, { initialEntries: ['/group/add'] });
  // Awaited: on a wide window the panel's code loads first, and React retries only in an awaited act.
  await act(async () => {
    render(<App router={router} />);
  });
  await user.type(await screen.findByLabelText(en.common.description), 'Pizza night');
  await user.click(screen.getByRole('tab', { name: items.tab }));
  await user.click(await screen.findByRole('button', { name: items.add }));
  await screen.findByRole('heading', { name: items.title });
  return { ...g, router };
}

/** The open item sheet (board ScanItemsSheet). */
export function itemSheet() {
  return screen.getByRole('dialog', { name: en.sheets.item.title });
}

/** Type an item in: "Add item", then its name and total in its sheet, and Save item. */
export async function typeItem(name: string, price: string, user = userEvent.setup()) {
  await user.click(screen.getByRole('button', { name: items.add }));
  const sheet = within(itemSheet());
  await user.type(sheet.getByLabelText(en.sheets.item.name), name);
  await user.type(sheet.getByLabelText(en.sheets.item.total), price);
  await user.click(sheet.getByRole('button', { name: en.sheets.item.save }));
}

/** Only this person's items change with a tap: "You" for Ana. */
export async function chooseFor(name: string, user = userEvent.setup()) {
  const chips = within(screen.getByRole('group', { name: items.choosing }));
  const chip = chips.getByRole('button', { name: name === 'Ana' ? items.you : name });
  if (chip.getAttribute('aria-pressed') === 'false') await user.click(chip);
  for (const other of chips.getAllByRole('button', { pressed: true })) {
    if (other !== chip) await user.click(other);
  }
}

/** "Add tax, tip or charge", one of its menu, and its amount (boards ScanManualExtras, ScanManualCharges). */
export async function addExtra(
  kind: keyof typeof items.extras,
  amount: string,
  user = userEvent.setup(),
) {
  await user.click(screen.getByRole('button', { name: items.addExtra }));
  await user.click(screen.getByRole('button', { name: items.extras[kind] }));
  // A new fee has no name yet: its amount is labelled as a service charge.
  const label = kind === 'service' ? items.unnamedFee : items.extras[kind];
  if (amount !== '') await user.type(screen.getByLabelText(items.amount(label)), amount);
}
