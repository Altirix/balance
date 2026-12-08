import { categoryById, newId } from '@balance/schema';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { en } from '../src/i18n/en';
import { seedBalancesGroup } from './balances-seed';
import { outboxEvents } from './expenses-support';
import { resetAll } from './helpers';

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

const trigger = (name: string) => screen.getByRole('button', { name: `Category: ${name}, change` });
const mark = () => screen.queryByText(pk.suggested);
const description = () => screen.getByLabelText(e.form.description);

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
    await screen.findByLabelText(e.form.amount);
    expect(trigger('Other')).toBeInTheDocument();
    expect(mark()).toBeNull();

    await userEvent.type(description(), 'Thames Water');
    expect(trigger('Utilities')).toBeInTheDocument();
    const row = screen.getByRole('radiogroup', { name: pk.sub('Utilities') });
    expect(within(row).getByRole('radio', { name: /Water/ })).toBeChecked();
    expect(mark()).toBeVisible();
    expect(mark()?.closest('.cat-picker')).not.toBeNull();

    await userEvent.clear(description());
    await userEvent.type(description(), 'Ana owes this');
    expect(trigger('Other')).toBeInTheDocument();
    expect(mark()).toBeNull();

    await userEvent.clear(description());
    await userEvent.type(description(), 'Petrol');
    await userEvent.type(screen.getByLabelText(e.form.amount), '40');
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
    await screen.findByLabelText(e.form.amount);
    await userEvent.type(description(), 'dog food');
    expect(trigger('Pets')).toBeInTheDocument();
    expect(mark()).toBeVisible();
  });

  it('stops for the form once a category is picked by hand', async () => {
    await seedBalancesGroup({ names: ['Ana', 'Ben'] });
    renderAt('/group/add');
    await screen.findByLabelText(e.form.amount);
    await userEvent.type(description(), 'Tesco');
    expect(trigger('Food')).toBeInTheDocument();

    await userEvent.click(trigger('Food'));
    await userEvent.click(screen.getByRole('radio', { name: /Household/ }));
    expect(trigger('Household')).toBeInTheDocument();
    expect(mark()).toBeNull();

    await userEvent.type(description(), ' petrol and rent');
    await userEvent.clear(description());
    await userEvent.type(description(), 'Petrol');
    expect(trigger('Household')).toBeInTheDocument();
    expect(mark()).toBeNull();

    await userEvent.type(screen.getByLabelText(e.form.amount), '12');
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    expect(await savedCategory()).toBe(categoryById('household').entityId);
  });

  it('a pick of the suggested category itself also counts as by hand', async () => {
    await seedBalancesGroup({ names: ['Ana', 'Ben'] });
    renderAt('/group/add');
    await screen.findByLabelText(e.form.amount);
    await userEvent.type(description(), 'Uber');
    expect(trigger('Transport')).toBeInTheDocument();
    expect(mark()).toBeVisible();
    await userEvent.click(trigger('Transport'));
    await userEvent.click(screen.getByRole('radio', { name: /Transport/ }));
    expect(mark()).toBeNull();
    await userEvent.clear(description());
    await userEvent.type(description(), 'Netflix');
    expect(trigger('Transport')).toBeInTheDocument();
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
    await screen.findByLabelText(e.form.amount);
    expect(trigger('Gifts')).toBeInTheDocument();
    await userEvent.clear(description());
    await userEvent.type(description(), 'Petrol');
    expect(trigger('Gifts')).toBeInTheDocument();
    expect(mark()).toBeNull();
  });
});
