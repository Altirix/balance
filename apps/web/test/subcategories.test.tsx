import type { ProjectionState } from '@balance/core';
import { categoryById, newId } from '@balance/schema';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { CategoryRow } from '../src/components/CategoryRow';
import { useCategoryGroups } from '../src/features/categories';
import { routes } from '../src/app/routes';
import {
  parseSearch,
  queryContextOf,
  queryDocs,
  queryMatcher,
} from '../src/features/expenses/query';
import { listExpenseRows } from '../src/features/expenses/list';
import { en } from '../src/i18n/en';
import { categoryRow, chosenCategory, openCategorySheet } from './category-row-support';
import { dateInZone } from '../src/group/events';
import { seedBalancesGroup } from './balances-seed';
import { outboxEvents } from './expenses-support';
import { addEveryoneToSplit, resetAll } from './helpers';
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

/** The Category row, once it shows `name` ("Utilities › Water"). */
const chosen = chosenCategory;
/** The Category row: opens the sheet with every category. */
const more = categoryRow;
const chooseButton = () => screen.findByRole('button', { name: new RegExp(c.editor.choose) });
/** "More…", once the chip of `shown` is the chosen one. */
function openFrom(shown: string): HTMLElement {
  expect(chosen(shown)).toBeInTheDocument();
  return more();
}
const list = () => screen.getByRole('listbox', { name: pk.chooser(en.common.category) });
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
    await addEveryoneToSplit();
    await screen.findByLabelText(en.common.amount);

    await openCategorySheet(openFrom('Other'));
    // The sheet loads on first use.
    await screen.findByRole('dialog', { name: en.common.category });
    // One list: each parent, then its sub-categories in a group named after it.
    expect(subsOf('Utilities')).toEqual([
      'Water',
      'Electricity',
      'Gas',
      'Internet',
      'Council tax',
      'Phone',
    ]);
    const options = within(list()).getAllByRole('option');
    const at = (name: string) => options.findIndex((o) => o.textContent?.endsWith(name));
    expect(at('Water')).toBe(at('Utilities') + 1);
    expect(within(list()).queryByRole('group', { name: 'Other' })).toBeNull();
    // No "None": the parent itself is the choice for the parent.
    expect(within(list()).queryByRole('option', { name: 'None' })).toBeNull();

    await userEvent.click(within(list()).getByRole('option', { name: 'Electricity' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(chosen('Utilities › Electricity')).toHaveTextContent('Utilities › Electricity');

    // Open again: Electricity is ticked, its parent is not.
    await openCategorySheet(openFrom('Utilities › Electricity'));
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

    await userEvent.type(screen.getByLabelText(en.common.amount), '60');
    await userEvent.type(screen.getByLabelText(en.common.description), 'Power');
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created') throw new Error('expected a created expense');
    expect(event.payload.category_id).toBe(ELECTRICITY);
  });

  it('picks the parent itself, and a search keeps a parent or its sub-categories in view', async () => {
    await seedBalancesGroup({ names: ['Ana', 'Ben'] });
    renderAt('/group/add');
    await addEveryoneToSplit();
    await screen.findByLabelText(en.common.amount);
    const user = userEvent.setup();
    const search = () => screen.getByRole('searchbox', { name: en.common.searchCategories });

    // A sub-category match shows its parent as context; Enter picks the match, not the parent.
    await openCategorySheet(openFrom('Other'), user);
    await user.type(search(), 'wat');
    expect(
      within(list())
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Utilities', 'Water']);
    await user.keyboard('{Enter}');
    expect(chosen('Utilities › Water')).toBeVisible();
    expect(more()).toHaveFocus();

    // A parent match shows all its sub-categories.
    await openCategorySheet(openFrom('Utilities › Water'), user);
    await user.type(search(), 'utilit');
    expect(subsOf('Utilities')).toHaveLength(6);
    expect(within(list()).getAllByRole('option')).toHaveLength(7);

    // Tapping the parent files the expense under the parent itself.
    await user.click(within(list()).getByRole('option', { name: 'Utilities' }));
    expect(chosen('Utilities')).toBeVisible();
    expect(more()).toHaveFocus();

    // Arrow keys walk into the sub-categories too.
    await openCategorySheet(openFrom('Utilities'), user);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(chosen('Utilities › Water')).toBeVisible();

    await openCategorySheet(openFrom('Utilities › Water'), user);
    await user.click(within(list()).getByRole('option', { name: 'Food' }));
    expect(chosen('Food')).toBeVisible();

    await user.type(screen.getByLabelText(en.common.amount), '5');
    await user.type(screen.getByLabelText(en.common.description), 'Bread');
    await user.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created') throw new Error('expected a created expense');
    expect(event.payload.category_id).toBe(categoryById('food').entityId);
  });

  it('picks a sub-category under its parent and saves the parent when chosen', async () => {
    await seedBalancesGroup({ names: ['Ana', 'Ben'] });
    renderAt('/group/add');
    await addEveryoneToSplit();
    await screen.findByLabelText(en.common.amount);
    await openCategorySheet(openFrom('Other'));
    await userEvent.click(within(list()).getByRole('option', { name: 'Water' }));
    await openCategorySheet(openFrom('Utilities › Water'));
    await userEvent.click(within(list()).getByRole('option', { name: 'Utilities' }));
    await userEvent.type(screen.getByLabelText(en.common.amount), '10');
    await userEvent.type(screen.getByLabelText(en.common.description), 'Meter');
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
    await screen.findByLabelText(en.common.amount);
    await openCategorySheet(openFrom('Other'));
    expect(subsOf('Pets')).toEqual(['Vet']);
    await userEvent.click(within(list()).getByRole('option', { name: 'Vet' }));
    expect(chosen('Pets › Vet')).toBeVisible();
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
      const view = render(<PickerRow state={state} value={value} />);
      await openCategorySheet(
        screen.getByRole('button', { name: `${en.common.category}: ${path}, change` }),
      );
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
    expect(subsOf('Utilities').at(-1)).toBe(`${c.archivedOption('Fees')}✓`);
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
  it('lists the defaults with theirs, adds sub-categories, moves one, and deletes', async () => {
    await seedBalancesGroup({ names: ['Ana', 'Ben'] });
    const router = renderAt('/more/categories');
    const p = c.pages;
    const ed = c.editor;
    const row = (name: string) => screen.getByRole('link', { name: new RegExp(`^${name}`) });
    const parents = () => screen.getByRole('dialog');
    const builtIn = await screen.findByRole('list', { name: p.builtIn });
    expect(within(builtIn).getByText(p.subCount(6))).toBeInTheDocument();

    // A sub-category under a built-in parent, from its page (board CategoryDetail).
    await userEvent.click(row('Utilities'));
    const subs = await screen.findByRole('list', { name: p.subsHeading });
    expect(within(subs).getByText('Council tax')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: c.addSubTo('Utilities') }));
    // Opened from a parent, the Category line shows it and the sub-category is typed under it.
    expect(await screen.findByText(ed.colourOf('Utilities'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: ed.createSub })).toBeDisabled();
    await userEvent.type(screen.getByLabelText(ed.subName), 'Bins');
    await userEvent.click(screen.getByRole('button', { name: ed.createSub }));
    expect(await screen.findByText(c.added('Bins'))).toBeInTheDocument();
    const [created] = await outboxEvents();
    expect(created?.type === 'category.created' && created.payload).toMatchObject({
      name: 'Bins',
      parent_id: UTILITIES,
    });
    // Back on the Utilities page, with Bins among its sub-categories.
    const after = await screen.findByRole('list', { name: p.subsHeading });
    expect(await within(after).findByText('Bins')).toBeInTheDocument();
    await router.navigate('/more/categories');
    expect(await screen.findByText(p.subCount(7))).toBeInTheDocument();
    expect(screen.getByText(p.inParent('Utilities'))).toBeInTheDocument();

    // A default sub-category name is taken; a new category and a sub-category in it at once.
    await userEvent.click(screen.getByRole('link', { name: en.common.newCategory }));
    await userEvent.click(await chooseButton());
    await userEvent.click(screen.getByRole('button', { name: ed.addNew }));
    await userEvent.type(screen.getByLabelText(en.common.name), 'water');
    expect(screen.getByText(c.errorDuplicate)).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText(en.common.name));
    await userEvent.type(screen.getByLabelText(en.common.name), 'Pets');
    await userEvent.click(screen.getByRole('button', { name: ed.add }));
    await userEvent.type(screen.getByLabelText(ed.subName), 'pets');
    expect(screen.getByText(c.errorDuplicate)).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText(ed.subName));
    await userEvent.type(screen.getByLabelText(ed.subName), 'Vet');
    await userEvent.click(screen.getByRole('button', { name: ed.createBoth }));
    await screen.findByText(c.added('Vet'));
    const [vet, pets] = (await outboxEvents()).slice(-2).reverse();
    const petsId = pets?.type === 'category.created' ? pets.entity_id : '';
    expect(pets?.type === 'category.created' && pets.payload.name).toBe('Pets');
    expect(vet?.type === 'category.created' && vet.payload).toMatchObject({
      name: 'Vet',
      parent_id: petsId,
    });
    await router.navigate('/more/categories');
    expect(await screen.findByText(p.inParent('Pets'))).toBeInTheDocument();

    // The sheet lists top-level categories only.
    await userEvent.click(screen.getByRole('link', { name: en.common.newCategory }));
    await userEvent.click(await chooseButton());
    expect(within(parents()).getByRole('button', { name: 'Pets' })).toBeInTheDocument();
    expect(within(parents()).queryByRole('button', { name: 'Water' })).toBeNull();
    await userEvent.click(within(parents()).getByRole('button', { name: 'Pets' }));
    expect(screen.getByText(ed.colourOf('Pets'))).toBeInTheDocument();

    // Pets has a sub-category: it stays at the top level.
    await router.navigate('/more/categories');
    await userEvent.click(await screen.findByRole('link', { name: /^Pets/ }));
    await userEvent.click(await screen.findByRole('link', { name: p.editLabel('Pets') }));
    expect(await screen.findByLabelText(en.common.name)).toHaveValue('Pets');
    expect(screen.getByRole('button', { name: /^Top level/ })).toBeDisabled();
    expect(screen.getByText(c.parentLocked)).toBeVisible();

    // Vet opens its editor directly, and can move to another top-level parent, never under itself.
    await router.navigate('/more/categories');
    await userEvent.click(await screen.findByRole('link', { name: /^Vet/ }));
    await userEvent.click(await screen.findByRole('button', { name: /colour$/ }));
    const names = within(parents())
      .getAllByRole('button')
      .map((o) => o.textContent);
    expect(names).not.toContain('Vet');
    await userEvent.click(within(parents()).getByRole('button', { name: 'Utilities' }));
    await userEvent.click(screen.getByRole('button', { name: en.common.save }));
    await screen.findByText(c.saved('Vet'));
    const events = await outboxEvents();
    const moved = events.at(-1);
    expect(moved?.type === 'category.updated' && moved.payload.parent_id).toBe(UTILITIES);

    // Promoted to the top level from the sheet's first row: it is saved with no parent.
    await router.navigate('/more/categories');
    await userEvent.click(await screen.findByRole('link', { name: /^Vet/ }));
    await userEvent.click(await screen.findByRole('button', { name: /colour$/ }));
    await userEvent.click(within(parents()).getByRole('button', { name: ed.topLevel }));
    expect(screen.getByLabelText(en.common.name)).toHaveValue('Vet');
    await userEvent.click(screen.getByRole('button', { name: en.common.save }));
    await screen.findByText(c.saved('Vet'));
    const promoted = (await outboxEvents()).at(-1);
    expect(promoted?.type === 'category.updated' && promoted.payload).not.toHaveProperty(
      'parent_id',
    );

    // Demoted back under Pets from its Top level line, then delete Pets: Vet leaves with it.
    await router.navigate('/more/categories');
    await userEvent.click(await screen.findByRole('link', { name: /^Vet/ }));
    await userEvent.click(await screen.findByRole('link', { name: p.editLabel('Vet') }));
    await userEvent.click(await screen.findByRole('button', { name: /^Top level/ }));
    expect(within(parents()).queryByRole('button', { name: ed.topLevel })).toBeNull();
    await userEvent.click(within(parents()).getByRole('button', { name: 'Pets' }));
    expect(screen.getByLabelText(ed.subName)).toHaveValue('Vet');
    await userEvent.click(screen.getByRole('button', { name: en.common.save }));
    await screen.findByText(c.saved('Vet'));
    await router.navigate('/more/categories');
    await userEvent.click(await screen.findByRole('link', { name: /^Pets/ }));
    await userEvent.click(await screen.findByRole('link', { name: p.editLabel('Pets') }));
    await userEvent.click(await screen.findByRole('button', { name: ed.deleteLabel('Pets') }));
    expect(screen.getByText(ed.confirmDeleteParent('Pets'))).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: ed.confirmYes }));
    await screen.findByText(ed.deletedNotice('Pets'));
    const deleted = await screen.findByRole('list', { name: p.deletedHeading(1) });
    expect(await within(deleted).findByText('Pets')).toBeInTheDocument();
    expect(within(deleted).queryByText(/Vet/)).toBeNull();
    expect(screen.queryByRole('link', { name: /^Vet/ })).toBeNull();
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
    const card = await screen.findByRole('region', { name: s.byCategory });
    // Sub-categories roll up into their parent and open in place (gap 84, board SummaryBudgets).
    expect(
      within(card)
        .getAllByRole('listitem')
        .map((r) => r.textContent),
    ).toEqual(['Utilities£\u202f100.0083%', 'Pets£\u202f20.0017%']);
    await userEvent.click(
      within(card).getByRole('button', { name: /Show the sub-categories of Utilities$/ }),
    );
    const subs = within(card).getAllByRole('listitem').slice(1, 4);
    expect(subs.map((r) => r.textContent)).toEqual([
      'Electricity£\u202f60.00',
      'Water£\u202f30.00',
      'Other Utilities£\u202f10.00',
    ]);
    await userEvent.click(
      within(card).getByRole('button', { name: /Hide the sub-categories of Utilities$/ }),
    );
    expect(within(card).getAllByRole('listitem')).toHaveLength(2);
  });

  it('finds the sub-categories of a parent in the expense list filter', () => {
    const { log, ana } = subcategoryLog();
    const rows = listExpenseRows(log.state, ana);
    const ctx = queryContextOf(log.state, ana, '2026-12-13');
    const docs = queryDocs(log.state, rows);
    const titles = (query: string) =>
      rows.filter(queryMatcher(docs, parseSearch(query, ctx))).map((r) => r.title);
    expect(titles('in:utilities').sort()).toEqual(['Bin fee', 'Meter reading', 'Water bill']);
    expect(titles('in:water')).toEqual(['Water bill']);
    const water = rows.find((r) => r.title === 'Water bill');
    expect(water?.category.label).toBe('Utilities › Water');
  });
});

function PickerRow(props: { state: Pick<ProjectionState, 'categories'>; value: string }) {
  return (
    <ul>
      <CategoryRow
        id="c"
        legend={en.common.category}
        categoryId={props.value}
        state={props.state}
        groups={useCategoryGroups(props.state, props.value)}
        onCategory={() => {}}
      />
    </ul>
  );
}
