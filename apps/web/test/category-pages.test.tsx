import { categoryById, newId } from '@balance/schema';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { dateInZone } from '../src/group/events';
import { en } from '../src/i18n/en';
import { seedBalancesGroup } from './balances-seed';
import { resetAll } from './helpers';

/* The category pages (gap 97, boards Categories, CategoryDetail, CategoryBudget). */

const c = en.categories;
const p = c.pages;
const TODAY = dateInZone('Europe/London');
const TRANSPORT = categoryById('transport').entityId;
const FUEL = categoryById('fuel').entityId;
const PETS = newId();

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

const seed = () =>
  seedBalancesGroup({
    names: ['Ana', 'Ben'],
    categories: [{ id: PETS, name: 'Pets', icon: 'paw-print' }],
    expenses: [
      {
        title: 'Diesel',
        date: TODAY,
        categoryId: FUEL,
        payers: { Ana: 1560 },
        shares: { Ana: 780, Ben: 780 },
      },
    ],
  });

beforeEach(resetAll);
afterEach(resetAll);

describe('category pages', () => {
  it('lists the group budget, your categories and the built-in ones with their lines', async () => {
    await seed();
    renderAt('/more/categories');
    const group = await screen.findByRole('list', { name: p.groupBudget });
    expect(within(group).getByRole('button', { name: /^Whole group/ })).toHaveTextContent(
      p.noBudgetYet,
    );
    const own = screen.getByRole('list', { name: p.yourCategories });
    expect(within(own).getByRole('link', { name: /^Pets/ })).toHaveTextContent('yours · no budget');
    const builtIn = screen.getByRole('list', { name: p.builtIn });
    expect(within(builtIn).getByRole('link', { name: /^Transport/ })).toHaveTextContent(
      p.subCount(3),
    );
    expect(within(builtIn).getByRole('link', { name: /^Food/ })).toHaveTextContent(/^Food$/);
  });

  it('sets a monthly budget on a built-in category from its page (board CategoryBudget)', async () => {
    await seed();
    renderAt(`/more/categories/${TRANSPORT}`);
    expect(await screen.findByText(p.builtInLine('£15.60'))).toBeInTheDocument();
    const subs = screen.getByRole('list', { name: p.subsHeading });
    expect(within(subs).getAllByText(p.subBuiltIn)).toHaveLength(3);
    await userEvent.click(screen.getByRole('button', { name: /^Monthly budget/ }));
    const sheet = screen.getByRole('dialog', { name: c.budgetSheet.title('Transport') });
    await userEvent.type(within(sheet).getByLabelText(c.budgetSheet.amount), '12');
    expect(sheet).toHaveTextContent('£15.60 of £12.00 this month');
    await userEvent.click(within(sheet).getByRole('button', { name: c.budgetSheet.save }));
    expect(await screen.findByText(en.budget.saved('Transport'))).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: /£12\.00 · £15\.60 used, £3\.60 over$/ }),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /^Monthly budget/ }));
    const again = screen.getByRole('dialog', { name: c.budgetSheet.title('Transport') });
    expect(within(again).getByLabelText(c.budgetSheet.amount)).toHaveValue('12.00');
    await userEvent.click(within(again).getByRole('button', { name: c.budgetSheet.remove }));
    expect(await screen.findByText(en.budget.cleared('Transport'))).toBeInTheDocument();
  });

  it('sets the group budget from the list (board CategoriesGroupBudget)', async () => {
    await seed();
    renderAt('/more/categories');
    await userEvent.click(await screen.findByRole('button', { name: /^Whole group/ }));
    const sheet = screen.getByRole('dialog', { name: c.budgetSheet.groupTitle });
    await userEvent.type(within(sheet).getByLabelText(c.budgetSheet.amount), 'x');
    await userEvent.click(within(sheet).getByRole('button', { name: c.budgetSheet.save }));
    expect(within(sheet).getByRole('alert')).toHaveTextContent(en.budget.errorAmount);
    await userEvent.clear(within(sheet).getByLabelText(c.budgetSheet.amount));
    await userEvent.type(within(sheet).getByLabelText(c.budgetSheet.amount), '800');
    await userEvent.click(within(sheet).getByRole('button', { name: c.budgetSheet.save }));
    expect(
      await screen.findByRole('button', { name: /^Whole group£800\.00 a month · £15\.60 used$/ }),
    ).toBeInTheDocument();
  });
});
