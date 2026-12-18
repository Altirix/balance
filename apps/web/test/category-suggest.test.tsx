import { categoryById, newId } from '@balance/schema';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { en } from '../src/i18n/en';
import { categoryRow, chosenCategory, openCategorySheet } from './category-row-support';
import { seedBalancesGroup } from './balances-seed';
import { outboxEvents } from './expenses-support';
import { addEveryoneToSplit, resetAll } from './helpers';

/*
 * Category suggestion in the expense form (D41): the category follows the description until the
 * person picks one by hand, with a "Suggested" mark; an edit never changes the stored category.
 */

const pk = en.categories.picker;
const e = en.expenses;

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

/** The Category row, once it shows `name` ("Utilities › Water"). */
const chosen = chosenCategory;
/** The Category row: opens the sheet with every category. */
const more = categoryRow;
/** "More…", once the chip of `shown` is the chosen one. */
function openFrom(shown: string): HTMLElement {
  expect(chosen(shown)).toBeInTheDocument();
  return more();
}
const mark = () => screen.queryByText(en.common.suggested);
const description = () => screen.getByLabelText(en.common.description);
const sheet = () => screen.queryByRole('dialog', { name: en.common.category });
const list = () => screen.getByRole('listbox', { name: pk.chooser(en.common.category) });

/** Opens the sheet from the field that shows `shown` and taps the option `name` in it. */
async function pick(shown: string, name: string): Promise<void> {
  await openCategorySheet(openFrom(shown));
  await userEvent.click(within(list()).getByRole('option', { name }));
  expect(sheet()).toBeNull();
}

beforeEach(resetAll);
afterEach(resetAll);

async function savedCategory(): Promise<string> {
  await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
  const [event] = await outboxEvents();
  if (event?.type !== 'expense.created') throw new Error('expected a created expense');
  return event.payload.category_id;
}

describe('category suggestion in the expense form', () => {
  it('follows the description with a mark, and goes back to Other with no suggestion', async () => {
    await seedBalancesGroup({ names: ['Ana', 'Ben'] });
    renderAt('/group/add');
    await addEveryoneToSplit();
    await screen.findByLabelText(en.common.amount);
    expect(chosen('Other')).toBeInTheDocument();
    expect(mark()).toBeNull();

    await userEvent.type(description(), 'Thames Water');
    expect(chosen('Utilities › Water')).toBeInTheDocument();
    expect(mark()).toBeVisible();
    // The mark sits in the Category row and is the row's description for a screen reader.
    expect(mark()?.closest('button')).toBe(chosen('Utilities › Water'));
    expect(chosen('Utilities › Water')).toHaveAccessibleDescription(en.common.suggested);
    // The sheet ticks the suggested sub-category under its parent.
    await openCategorySheet(openFrom('Utilities › Water'));
    // The sheet loads on first use.
    await screen.findByRole('dialog', { name: en.common.category });
    const utilities = within(list()).getByRole('group', { name: 'Utilities' });
    expect(within(utilities).getByRole('option', { name: 'Water' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await userEvent.click(screen.getByRole('button', { name: en.common.close }));
    expect(sheet()).toBeNull();

    await userEvent.clear(description());
    await userEvent.type(description(), 'Ana owes this');
    expect(chosen('Other')).toBeInTheDocument();
    expect(mark()).toBeNull();
    expect(chosen('Other')).not.toHaveAccessibleDescription(en.common.suggested);

    await userEvent.clear(description());
    await userEvent.type(description(), 'Petrol');
    await userEvent.type(screen.getByLabelText(en.common.amount), '40');
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    expect(await savedCategory()).toBe(categoryById('fuel').entityId);
  });

  it("prefers the group's own earlier choice, a custom category too", async () => {
    const pets = newId();
    await seedBalancesGroup({
      names: ['Ana', 'Ben'],
      categories: [{ id: pets, name: 'Pets', icon: '🐶' }],
      expenses: [
        {
          title: 'Dog food',
          categoryId: pets,
          payers: { Ana: 1000 },
          shares: { Ana: 500, Ben: 500 },
        },
      ],
    });
    renderAt('/group/add');
    await screen.findByLabelText(en.common.amount);
    await userEvent.type(description(), 'dog food');
    expect(chosen('Pets')).toBeInTheDocument();
    expect(mark()).toBeVisible();
  });

  it('stops for the form once a category is picked by hand', async () => {
    await seedBalancesGroup({ names: ['Ana', 'Ben'] });
    renderAt('/group/add');
    await addEveryoneToSplit();
    await screen.findByLabelText(en.common.amount);
    await userEvent.type(description(), 'Tesco');
    expect(chosen('Food')).toBeInTheDocument();

    await pick('Food', 'Household');
    expect(chosen('Household')).toBeInTheDocument();
    expect(mark()).toBeNull();

    await userEvent.type(description(), ' petrol and rent');
    await userEvent.clear(description());
    await userEvent.type(description(), 'Petrol');
    expect(chosen('Household')).toBeInTheDocument();
    expect(mark()).toBeNull();

    await userEvent.type(screen.getByLabelText(en.common.amount), '12');
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    expect(await savedCategory()).toBe(categoryById('household').entityId);
  });

  it('a pick of the suggested category itself also counts as by hand', async () => {
    await seedBalancesGroup({ names: ['Ana', 'Ben'] });
    renderAt('/group/add');
    await screen.findByLabelText(en.common.amount);
    await userEvent.type(description(), 'Uber');
    expect(chosen('Transport')).toBeInTheDocument();
    expect(mark()).toBeVisible();
    await pick('Transport', 'Transport');
    expect(mark()).toBeNull();
    await userEvent.clear(description());
    await userEvent.type(description(), 'Netflix');
    expect(chosen('Transport')).toBeInTheDocument();
  });

  it('opening and closing the sheet without a pick keeps the suggestion', async () => {
    await seedBalancesGroup({ names: ['Ana', 'Ben'] });
    renderAt('/group/add');
    await screen.findByLabelText(en.common.amount);
    await userEvent.type(description(), 'Tesco');
    expect(chosen('Food')).toBeInTheDocument();

    // The close button, then Escape, then a tap on the backdrop: none is a pick.
    await openCategorySheet(openFrom('Food'));
    await userEvent.click(screen.getByRole('button', { name: en.common.close }));
    expect(sheet()).toBeNull();
    await openCategorySheet(openFrom('Food'));
    await userEvent.keyboard('{Escape}');
    expect(sheet()).toBeNull();
    await openCategorySheet(openFrom('Food'));
    const backdrop = sheet()?.parentElement;
    if (backdrop == null) throw new Error('expected the sheet backdrop');
    await userEvent.click(backdrop);
    expect(sheet()).toBeNull();
    expect(mark()).toBeVisible();

    await userEvent.clear(description());
    await userEvent.type(description(), 'Uber');
    expect(chosen('Transport')).toBeInTheDocument();
    expect(mark()).toBeVisible();
  });

  it('editing a saved expense never changes its category', async () => {
    const seeded = await seedBalancesGroup({
      names: ['Ana', 'Ben'],
      expenses: [
        {
          title: 'Bits',
          categoryId: categoryById('gifts').entityId,
          payers: { Ana: 1000 },
          shares: { Ana: 500, Ben: 500 },
        },
      ],
    });
    const expense = seeded.events.find((x) => x.type === 'expense.created');
    if (expense === undefined) throw new Error('expected a seeded expense');
    renderAt(`/expenses/${expense.entity_id}/edit`);
    await screen.findByLabelText(en.common.amount);
    expect(chosen('Gifts')).toBeInTheDocument();
    await userEvent.clear(description());
    await userEvent.type(description(), 'Petrol');
    expect(chosen('Gifts')).toBeInTheDocument();
    expect(mark()).toBeNull();
  });
});
