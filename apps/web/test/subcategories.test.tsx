import { categoryById, newId } from '@balance/schema';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { filterRows, NO_FILTERS } from '../src/screens/expenses/list-model';
import { listExpenseRows } from '../src/features/expenses/view';
import { en } from '../src/i18n/en';
import { dateInZone } from '../src/group/events';
import { seedBalancesGroup } from './balances-seed';
import { outboxEvents } from './expenses-support';
import { resetAll } from './helpers';
import { subcategoryLog } from './export-support';

/*
 * Sub-categories in the web app (D37): the second row of the category picker, the categories
 * screen with sub-categories under their parent, the summary breakdown, and the list filter.
 */

const c = en.categories;
const pk = c.picker;
const e = en.expenses;
const s = en.summary;
const TODAY = dateInZone('Europe/London');
const UTILITIES = categoryById('utilities').entityId;
const WATER = categoryById('water').entityId;
const ELECTRICITY = categoryById('electricity').entityId;

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

const trigger = (name: string) => screen.getByRole('button', { name: `Category: ${name}, change` });
const subRow = (parent: string) => screen.queryByRole('radiogroup', { name: pk.sub(parent) });

beforeEach(resetAll);
afterEach(resetAll);

describe('category picker with sub-categories', () => {
  it('offers the sub-categories of the chosen category, None first, and saves one category', async () => {
    await seedBalancesGroup({ names: ['Ana', 'Ben'] });
    renderAt('/group/add');
    await screen.findByLabelText(e.form.amount);
    // Other has no sub-category: no second row.
    expect(subRow('Other')).toBeNull();

    await userEvent.click(trigger('Other'));
    await userEvent.click(screen.getByRole('radio', { name: /Utilities/ }));
    const row = subRow('Utilities') as HTMLElement;
    const radios = within(row).getAllByRole('radio');
    expect(radios.map((r) => r.closest('label')?.textContent)).toEqual([
      pk.subNone,
      '💧 Water',
      '⚡ Electricity',
      '🔥 Gas',
      '📶 Internet',
      '🏛️ Council tax',
      '📱 Phone',
    ]);
    expect(within(row).getByRole('radio', { name: pk.subNone })).toBeChecked();

    await userEvent.click(within(row).getByRole('radio', { name: /Electricity/ }));
    expect(within(row).getByRole('radio', { name: /Electricity/ })).toBeChecked();
    // The top-level choice stays Utilities.
    expect(trigger('Utilities')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(e.form.amount), '60');
    await userEvent.type(screen.getByLabelText(e.form.description), 'Power');
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created') throw new Error('expected a created expense');
    expect(event.payload.category_id).toBe(ELECTRICITY);
  });

  it('goes back to the parent with None, and a search finds a sub-category with its parent', async () => {
    await seedBalancesGroup({ names: ['Ana', 'Ben'] });
    renderAt('/group/add');
    await screen.findByLabelText(e.form.amount);
    await userEvent.click(trigger('Other'));
    await userEvent.type(screen.getByRole('searchbox', { name: pk.search }), 'wat');
    await userEvent.click(screen.getByRole('radio', { name: /Utilities › Water/ }));
    const row = subRow('Utilities') as HTMLElement;
    expect(within(row).getByRole('radio', { name: /Water/ })).toBeChecked();
    await userEvent.click(within(row).getByRole('radio', { name: pk.subNone }));
    expect(within(row).getByRole('radio', { name: pk.subNone })).toBeChecked();
    // Picking another top-level category hides the row.
    await userEvent.click(trigger('Utilities'));
    await userEvent.click(screen.getByRole('radio', { name: /Food/ }));
    expect(subRow('Utilities')).toBeNull();
  });

  it('shows a custom sub-category of a custom parent, and hides those of an archived parent', async () => {
    const pets = newId();
    const vet = newId();
    await seedBalancesGroup({
      names: ['Ana', 'Ben'],
      categories: [
        { id: pets, name: 'Pets', icon: '🐶' },
        { id: vet, name: 'Vet', icon: '🩺', parentId: pets },
      ],
    });
    renderAt('/group/add');
    await screen.findByLabelText(e.form.amount);
    await userEvent.click(trigger('Other'));
    // The sub-category is not a top-level choice.
    expect(screen.queryByRole('radio', { name: /Vet/ })).toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: /Pets/ }));
    expect(within(subRow('Pets') as HTMLElement).getByRole('radio', { name: /Vet/ })).toBeVisible();
  });
});

describe('categories screen with sub-categories', () => {
  it('lists the defaults with theirs, adds a sub-category, locks a parent, and archives', async () => {
    await seedBalancesGroup({ names: ['Ana', 'Ben'] });
    renderAt('/more/categories');
    const defaults = await screen.findByRole('list', { name: c.defaultsList });
    expect(
      within(within(defaults).getByRole('list', { name: c.subList('Utilities') })).getByText(
        /Council tax/,
      ),
    ).toBeInTheDocument();

    // A sub-category under a default parent.
    await userEvent.click(screen.getByRole('button', { name: c.addSubTo('Utilities') }));
    expect(screen.getByRole('heading', { name: c.addSubHeading('Utilities') })).toBeVisible();
    expect(screen.getByLabelText(c.parent)).toHaveValue(UTILITIES);
    await userEvent.type(screen.getByLabelText(c.name), 'Bins');
    await userEvent.click(screen.getByRole('button', { name: c.save }));
    expect(await screen.findByText(c.added('Bins'))).toBeInTheDocument();
    const [created] = await outboxEvents();
    expect(created?.type === 'category.created' && created.payload).toMatchObject({
      name: 'Bins',
      parent_id: UTILITIES,
    });
    expect(screen.getAllByRole('list', { name: c.subList('Utilities') })).toHaveLength(2);

    // A default sub-category name is taken.
    await userEvent.click(screen.getByRole('button', { name: c.add }));
    await userEvent.type(screen.getByLabelText(c.name), 'water');
    expect(screen.getByText(c.errorDuplicate)).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText(c.name));
    await userEvent.type(screen.getByLabelText(c.name), 'Pets');
    expect(screen.getByLabelText(c.parent)).toHaveValue('');
    await userEvent.click(screen.getByRole('button', { name: c.save }));
    await screen.findByText(c.added('Pets'));

    await userEvent.click(screen.getByRole('button', { name: c.addSubTo('Pets') }));
    await userEvent.type(screen.getByLabelText(c.name), 'Vet');
    await userEvent.click(screen.getByRole('button', { name: c.save }));
    await screen.findByText(c.added('Vet'));
    const custom = screen.getByRole('list', { name: c.customList });
    expect(
      within(within(custom).getByRole('list', { name: c.subList('Pets') })).getByRole('button', {
        name: c.edit('Vet'),
      }),
    ).toBeVisible();

    // Pets has a sub-category: it stays top-level. Its parent list never offers Vet or itself.
    await userEvent.click(screen.getByRole('button', { name: c.edit('Pets') }));
    const parent = screen.getByLabelText(c.parent);
    expect(parent).toBeDisabled();
    expect(screen.getByText(c.parentLocked)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: c.cancel }));

    // Vet can move to another top-level parent.
    await userEvent.click(screen.getByRole('button', { name: c.edit('Vet') }));
    const options = within(screen.getByLabelText(c.parent)).getAllByRole('option');
    expect(options.map((o) => o.textContent)).not.toContain('🏷️ Vet');
    expect(options.some((o) => o.textContent?.includes('Water'))).toBe(false);
    await userEvent.selectOptions(screen.getByLabelText(c.parent), UTILITIES);
    await userEvent.click(screen.getByRole('button', { name: c.save }));
    await screen.findByText(c.saved('Vet'));
    const events = await outboxEvents();
    const moved = events.at(-1);
    expect(moved?.type === 'category.updated' && moved.payload.parent_id).toBe(UTILITIES);

    // Back under Pets, then archive Pets: Vet leaves the lists and shows as archived.
    await userEvent.click(screen.getByRole('button', { name: c.edit('Vet') }));
    await userEvent.selectOptions(
      screen.getByLabelText(c.parent),
      screen.getByRole('option', { name: /Pets/ }),
    );
    await userEvent.click(screen.getByRole('button', { name: c.save }));
    await screen.findByText(c.saved('Vet'));
    await userEvent.click(screen.getByRole('button', { name: c.edit('Pets') }));
    await userEvent.click(screen.getByRole('button', { name: c.archive('Pets') }));
    expect(screen.getByText(c.confirmArchiveParent('Pets'))).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: c.confirmYes }));
    await screen.findByText(c.archived('Pets'));
    const archived = screen.getByRole('list', { name: c.archivedList });
    expect(within(archived).getByText(/Pets › Vet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: c.edit('Vet') })).toBeNull();
  });
});

describe('summary breakdown and filters', () => {
  it('rolls sub-categories up and opens the breakdown with the remainder last', async () => {
    const pets = newId();
    const vet = newId();
    await seedBalancesGroup({
      names: ['Ana', 'Ben'],
      categories: [
        { id: pets, name: 'Pets', icon: '🐶' },
        { id: vet, name: 'Vet', icon: '🩺', parentId: pets },
      ],
      expenses: [
        {
          title: 'Water',
          date: TODAY,
          categoryId: WATER,
          payers: { Ana: 3000 },
          shares: { Ana: 3000 },
        },
        {
          title: 'Power',
          date: TODAY,
          categoryId: ELECTRICITY,
          payers: { Ana: 6000 },
          shares: { Ana: 6000 },
        },
        {
          title: 'Meter',
          date: TODAY,
          categoryId: UTILITIES,
          payers: { Ana: 1000 },
          shares: { Ana: 1000 },
        },
        {
          title: 'Jabs',
          date: TODAY,
          categoryId: vet,
          payers: { Ben: 2000 },
          shares: { Ben: 2000 },
        },
      ],
    });
    renderAt('/summaries');
    const table = await screen.findByRole('table', { name: s.categoryTable });
    expect(
      within(table)
        .getAllByRole('row')
        .map((r) => r.textContent),
    ).toEqual([
      `${s.columnCategory}${s.columnAmount}${s.columnShare}`,
      '💡 Utilities+£100.0083%',
      '🐶 Pets+£20.0017%',
    ]);
    await userEvent.click(
      within(table).getByRole('button', { name: s.showBreakdown('Utilities') }),
    );
    const rows = within(table)
      .getAllByRole('row')
      .map((r) => r.textContent);
    expect(rows.slice(1, 5)).toEqual([
      '💡 Utilities−£100.0083%',
      '⚡ Electricity£60.0060% of Utilities',
      '💧 Water£30.0030% of Utilities',
      '💡 Other Utilities£10.0010% of Utilities',
    ]);
    await userEvent.click(
      within(table).getByRole('button', { name: s.hideBreakdown('Utilities') }),
    );
    expect(within(table).getAllByRole('row')).toHaveLength(3);
  });

  it('finds the sub-categories of a parent in the expense list filter', () => {
    const { log, ana } = subcategoryLog();
    const rows = listExpenseRows(log.state, ana);
    const titles = (category: string) =>
      filterRows(rows, { ...NO_FILTERS, category }, ana).map((r) => r.title);
    expect(titles(UTILITIES).sort()).toEqual(['Bin fee', 'Meter reading', 'Water bill']);
    expect(titles(WATER)).toEqual(['Water bill']);
    const water = rows.find((r) => r.title === 'Water bill');
    expect(water?.category.label).toBe('Utilities › Water');
  });
});
