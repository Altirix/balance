import type { ProjectionState } from '@balance/core';
import { categoryById, newId } from '@balance/schema';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { CategoryPicker } from '../src/components/CategoryPicker';
import { routes } from '../src/app/routes';
import { filterRows } from '../src/screens/expenses/list-model';
import {
  parseSearch,
  queryContextOf,
  queryDocs,
  queryMatcher,
} from '../src/features/expenses/query';
import { listExpenseRows } from '../src/features/expenses/view';
import { en } from '../src/i18n/en';
import { dateInZone } from '../src/group/events';
import { seedBalancesGroup } from './balances-seed';
import { outboxEvents } from './expenses-support';
import { resetAll } from './helpers';
import { subcategoryLog } from './export-support';

/*
 * Sub-categories in the web app (D37): the category picker list, the categories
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
const list = () => screen.getByRole('listbox', { name: pk.chooser(e.form.category) });
/** The options under a parent in the open sheet, by their text. */
const subsOf = (parent: string) =>
  within(within(list()).getByRole('group', { name: parent }))
    .getAllByRole('option')
    .map((o) => o.textContent);

/** A custom category record, as the fold makes it. */
function record(id: string, name: string, icon: string, archived: boolean, parentId?: string) {
  return {
    id,
    version: 1,
    lastSeq: 1,
    lastEventId: newId(),
    conflict: false,
    batchId: null,
    data: { name, icon, ...(parentId === undefined ? {} : { parent_id: parentId }) },
    archived,
  };
}

beforeEach(resetAll);
afterEach(resetAll);

describe('category picker with sub-categories', () => {
  it('lists the sub-categories under their parent and saves one category', async () => {
    await seedBalancesGroup({ names: ['Ana', 'Ben'] });
    renderAt('/group/add');
    await screen.findByLabelText(e.form.amount);

    await userEvent.click(trigger('Other'));
    // One list: each parent, then its sub-categories in a group named after it.
    expect(subsOf('Utilities')).toEqual([
      '💧Water',
      '⚡Electricity',
      '🔥Gas',
      '📶Internet',
      '🏛️Council tax',
      '📱Phone',
    ]);
    const options = within(list()).getAllByRole('option');
    const at = (name: string) => options.findIndex((o) => o.textContent?.endsWith(name));
    expect(at('Water')).toBe(at('Utilities') + 1);
    expect(within(list()).queryByRole('group', { name: 'Other' })).toBeNull();
    // No "None": the parent itself is the choice for the parent.
    expect(within(list()).queryByRole('option', { name: 'None' })).toBeNull();

    await userEvent.click(within(list()).getByRole('option', { name: 'Electricity' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(trigger('Utilities › Electricity')).toHaveTextContent('⚡Utilities › Electricity');

    // Open again: Electricity is ticked, its parent is not.
    await userEvent.click(trigger('Utilities › Electricity'));
    expect(within(list()).getByRole('option', { name: 'Electricity' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(within(list()).getByRole('option', { name: 'Utilities' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    expect(within(list()).getAllByRole('option', { selected: true })).toHaveLength(1);
    await userEvent.keyboard('{Escape}');

    await userEvent.type(screen.getByLabelText(e.form.amount), '60');
    await userEvent.type(screen.getByLabelText(e.form.description), 'Power');
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created') throw new Error('expected a created expense');
    expect(event.payload.category_id).toBe(ELECTRICITY);
  });

  it('picks the parent itself, and a search keeps a parent or its sub-categories in view', async () => {
    await seedBalancesGroup({ names: ['Ana', 'Ben'] });
    renderAt('/group/add');
    await screen.findByLabelText(e.form.amount);
    const user = userEvent.setup();
    const search = () => screen.getByRole('searchbox', { name: pk.search });

    // A sub-category match shows its parent as context; Enter picks the match, not the parent.
    await user.click(trigger('Other'));
    await user.type(search(), 'wat');
    expect(
      within(list())
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['💡Utilities', '💧Water']);
    await user.keyboard('{Enter}');
    expect(trigger('Utilities › Water')).toHaveFocus();

    // A parent match shows all its sub-categories.
    await user.click(trigger('Utilities › Water'));
    await user.type(search(), 'utilit');
    expect(subsOf('Utilities')).toHaveLength(6);
    expect(within(list()).getAllByRole('option')).toHaveLength(7);

    // Tapping the parent files the expense under the parent itself.
    await user.click(within(list()).getByRole('option', { name: 'Utilities' }));
    expect(trigger('Utilities')).toHaveFocus();

    // Arrow keys walk into the sub-categories too.
    await user.click(trigger('Utilities'));
    await user.keyboard('{ArrowDown}{Enter}');
    expect(trigger('Utilities › Water')).toBeVisible();

    await user.click(trigger('Utilities › Water'));
    await user.click(within(list()).getByRole('option', { name: 'Food' }));
    expect(trigger('Food')).toBeVisible();

    await user.type(screen.getByLabelText(e.form.amount), '5');
    await user.type(screen.getByLabelText(e.form.description), 'Bread');
    await user.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created') throw new Error('expected a created expense');
    expect(event.payload.category_id).toBe(categoryById('food').entityId);
  });

  it('picks a sub-category under its parent and saves the parent when chosen', async () => {
    await seedBalancesGroup({ names: ['Ana', 'Ben'] });
    renderAt('/group/add');
    await screen.findByLabelText(e.form.amount);
    await userEvent.click(trigger('Other'));
    await userEvent.click(within(list()).getByRole('option', { name: 'Water' }));
    await userEvent.click(trigger('Utilities › Water'));
    await userEvent.click(within(list()).getByRole('option', { name: 'Utilities' }));
    await userEvent.type(screen.getByLabelText(e.form.amount), '10');
    await userEvent.type(screen.getByLabelText(e.form.description), 'Meter');
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created') throw new Error('expected a created expense');
    expect(event.payload.category_id).toBe(UTILITIES);
  });

  it('shows a custom sub-category of a custom parent under it, not at the top level', async () => {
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
    expect(subsOf('Pets')).toEqual(['🩺Vet']);
    await userEvent.click(within(list()).getByRole('option', { name: 'Vet' }));
    expect(trigger('Pets › Vet')).toBeVisible();
  });

  it('hides archived categories and their sub-categories, unless the record has one', async () => {
    const pets = newId();
    const vet = newId();
    const boat = newId();
    const fees = newId();
    const state = {
      categories: {
        [pets]: record(pets, 'Pets', '🐶', true),
        [vet]: record(vet, 'Vet', '🩺', false, pets),
        [boat]: record(boat, 'Boat', '⛵', false),
        [fees]: record(fees, 'Fees', '🧾', true, UTILITIES),
      },
    } as unknown as Pick<ProjectionState, 'categories'>;
    const open = async (value: string, path: string) => {
      const view = render(
        <CategoryPicker
          legend={e.form.category}
          name="c"
          state={state}
          value={value}
          onChange={() => {}}
        />,
      );
      await userEvent.click(trigger(path));
      return view;
    };

    // A new record: Pets, Vet, and Fees are hidden.
    let view = await open(UTILITIES, 'Utilities');
    expect(within(list()).queryByRole('option', { name: /Pets|Vet|Fees/ })).toBeNull();
    expect(within(list()).getByRole('option', { name: 'Boat' })).toBeVisible();
    view.unmount();

    // A record filed under the archived sub-category keeps it under its parent, marked.
    view = await open(fees, `Utilities › ${c.archivedOption('Fees')}`);
    // The chosen one carries the tick.
    expect(subsOf('Utilities').at(-1)).toBe(`🧾${c.archivedOption('Fees')}✓`);
    view.unmount();

    // A record under the archived parent keeps the parent, marked, last.
    view = await open(pets, c.archivedOption('Pets'));
    const options = within(list()).getAllByRole('option');
    expect(options.at(-1)).toHaveAccessibleName(c.archivedOption('Pets'));
    expect(within(list()).queryByRole('option', { name: 'Vet' })).toBeNull();
    view.unmount();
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
    const ctx = queryContextOf(log.state, ana, '2026-12-13');
    const docs = queryDocs(log.state, rows);
    const titles = (query: string) =>
      filterRows(rows, queryMatcher(docs, parseSearch(query, ctx))).map((r) => r.title);
    expect(titles('in:utilities').sort()).toEqual(['Bin fee', 'Meter reading', 'Water bill']);
    expect(titles('in:water')).toEqual(['Water bill']);
    const water = rows.find((r) => r.title === 'Water bill');
    expect(water?.category.label).toBe('Utilities › Water');
  });
});
