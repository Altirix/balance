import { budgetEntityId, type ProjectionState } from '@balance/core';
import { categoryById, newId } from '@balance/schema';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { buildActivity } from '../src/features/activity/build';
import { wholeMonthOf } from '../src/features/summary';
import {
  categoryNameProblem,
  categoryOptions,
  DEFAULT_CUSTOM_ICON,
} from '../src/features/categories';
import { dateInZone } from '../src/group/events';
import { en } from '../src/i18n/en';
import { findCategoryRow } from './category-row-support';
import { LogBuilder } from './activity-seed';
import { seedBalancesGroup } from './balances-seed';
import { resetAll } from './helpers';

const c = en.categories;
const b = en.budget;
const TODAY = dateInZone('Europe/London');

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

/** A custom category record, as the fold makes it. */
function record(id: string, name: string, archived: boolean) {
  return {
    id,
    version: 1,
    lastSeq: 1,
    lastEventId: newId(),
    conflict: false,
    batchId: null,
    data: { name, icon: '🐶' },
    archived,
  };
}

beforeEach(resetAll);
afterEach(resetAll);

describe('category helpers', () => {
  const live = newId();
  const old = newId();
  const state = {
    categories: { [live]: record(live, 'Pets', false), [old]: record(old, 'Boat', true) },
  } as unknown as Pick<ProjectionState, 'categories'>;

  it('list the defaults, then live custom categories; an archived one only when chosen', () => {
    const ids = categoryOptions(state).map((o) => o.id);
    expect(ids[0]).toBe(categoryById('food').entityId);
    expect(ids).toContain(live);
    expect(ids).not.toContain(old);
    const kept = categoryOptions(state, old);
    expect(kept.at(-1)).toMatchObject({ id: old, archived: true });
  });

  it('refuse a name that a default or a live custom category has', () => {
    expect(categoryNameProblem('food', state, null)).toBe('duplicate');
    expect(categoryNameProblem(' pets ', state, null)).toBe('duplicate');
    expect(categoryNameProblem('Pets', state, live)).toBeNull();
    expect(categoryNameProblem('Boat', state, null)).toBeNull();
    expect(categoryNameProblem('', state, null)).toBe('empty');
  });

  it('find a whole month in a summary range', () => {
    expect(wholeMonthOf({ from: '2026-02-01', to: '2026-02-28' })).toBe('2026-02');
    expect(wholeMonthOf({ from: '2024-02-01', to: '2024-02-28' })).toBeNull();
    expect(wholeMonthOf({ from: '2026-02-02', to: '2026-02-28' })).toBeNull();
    expect(wholeMonthOf({ from: '2026-01-01', to: '2026-12-31' })).toBeNull();
    expect(wholeMonthOf({ from: null, to: null })).toBeNull();
  });
});

describe('categories screen', () => {
  it('adds, renames, deletes and restores a custom category; the expense form follows', async () => {
    const e = c.editor;
    await seedBalancesGroup({ names: ['Ana', 'Ben'] });
    const router = renderAt('/more/categories');
    expect(await screen.findByText(c.pages.noOwn)).toBeInTheDocument();

    // New opens the editor page (sheet 17): no category yet, no Delete, Create category.
    await userEvent.click(screen.getByRole('link', { name: en.common.newCategory }));
    await userEvent.click(await screen.findByRole('button', { name: new RegExp(e.choose) }));
    await userEvent.click(screen.getByRole('button', { name: e.addNew }));
    const name = screen.getByLabelText(en.common.name);
    expect(name).toHaveValue('');
    await userEvent.type(name, 'Food');
    expect(screen.getByText(c.errorDuplicate)).toBeInTheDocument();
    await userEvent.clear(name);
    await userEvent.type(name, 'Pets');
    await userEvent.click(screen.getByRole('button', { name: e.add }));
    expect(screen.getByText(e.newMeta)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: e.create }));
    expect(await screen.findByText(c.added('Pets'))).toBeInTheDocument();
    // The notice comes when the event is stored; the list follows the group state, which is read
    // again from IndexedDB a moment later (useLiveQuery). So the list is waited for, not read at once.
    const list = await screen.findByRole('list', { name: c.pages.yourCategories });
    // Line art only (gap 96): no icon picked shows the tag.
    expect(await within(list).findByText('Pets')).toBeInTheDocument();
    expect(within(list).queryByText(DEFAULT_CUSTOM_ICON)).toBeNull();
    expect(within(list).getByText('yours · no budget')).toBeInTheDocument();

    // Yours open their page, with Edit in the header (gap 102).
    await userEvent.click(within(list).getByRole('link', { name: /^Pets/ }));
    await userEvent.click(await screen.findByRole('link', { name: c.pages.editLabel('Pets') }));
    await userEvent.clear(await screen.findByLabelText(en.common.name));
    await userEvent.type(screen.getByLabelText(en.common.name), 'Animals');
    // The icon grid (board CategoryIcons): one radio per line icon, 32 in all (gap 100).
    const icons = screen.getByRole('radiogroup', { name: c.icon });
    expect(within(icons).getAllByRole('radio')).toHaveLength(32);
    expect(within(icons).getByRole('radio', { name: 'waves' })).toBeInTheDocument();
    await userEvent.click(within(icons).getByRole('radio', { name: 'paw print' }));
    expect(within(icons).getByRole('radio', { name: 'paw print' })).toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: en.common.save }));
    expect(await screen.findByText(c.saved('Animals'))).toBeInTheDocument();

    await router.navigate('/group/add');
    await userEvent.click(await findCategoryRow());
    expect(await screen.findByRole('option', { name: 'Animals' })).toBeInTheDocument();

    // Delete, asked once (gap 103): it moves to Deleted, and Restore brings it back.
    await router.navigate('/more/categories');
    await userEvent.click(await screen.findByRole('link', { name: /^Animals/ }));
    await userEvent.click(await screen.findByRole('link', { name: c.pages.editLabel('Animals') }));
    await userEvent.click(await screen.findByRole('button', { name: e.deleteLabel('Animals') }));
    expect(screen.getByText(e.confirmDelete('Animals'))).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: e.confirmYes }));
    expect(await screen.findByText(e.deletedNotice('Animals'))).toBeInTheDocument();
    const deleted = await screen.findByRole('list', { name: c.pages.deletedHeading(1) });
    expect(await within(deleted).findByText('Animals')).toBeInTheDocument();
    expect(within(deleted).getByText(/^deleted/)).toBeInTheDocument();

    await router.navigate('/group/add');
    await userEvent.click(await findCategoryRow());
    await screen.findByRole('option', { name: 'Food' });
    expect(screen.queryByRole('option', { name: 'Animals' })).not.toBeInTheDocument();

    await router.navigate('/more/categories');
    await userEvent.click(
      await screen.findByRole('button', { name: c.pages.restoreLabel('Animals') }),
    );
    expect(await screen.findByText(c.pages.restored('Animals'))).toBeInTheDocument();
    const mine = await screen.findByRole('list', { name: c.pages.yourCategories });
    expect(await within(mine).findByText('Animals')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole('list', { name: /^Deleted/ })).not.toBeInTheDocument(),
    );
  });
});

describe('monthly budget', () => {
  const PETS = newId();
  const seed = () =>
    seedBalancesGroup({
      names: ['Ana', 'Ben'],
      categories: [{ id: PETS, name: 'Pets', icon: '🐶' }],
      expenses: [
        {
          title: 'Vet',
          date: TODAY,
          categoryId: PETS,
          payers: { Ana: 9000 },
          shares: { Ana: 4500, Ben: 4500 },
        },
        { title: 'Bus', date: TODAY, payers: { Ben: 3000 }, shares: { Ana: 1000, Ben: 2000 } },
      ],
    });

  it('budgets set on the category pages show in By category on Summary, and clear', async () => {
    await seed();
    const router = renderAt('/more/categories');
    const sh = c.budgetSheet;
    // The group budget, from the list (board CategoriesGroupBudget).
    await userEvent.click(await screen.findByRole('button', { name: /^Whole group/ }));
    let sheet = screen.getByRole('dialog', { name: en.common.groupBudget });
    await userEvent.type(within(sheet).getByLabelText(en.common.amount), '100');
    await userEvent.click(within(sheet).getByRole('button', { name: sh.save }));
    expect(await screen.findByText(b.saved(en.common.wholeGroup))).toBeInTheDocument();

    // By category leads with the group budget, over it in red words (gaps 83, 85).
    await router.navigate('/summaries');
    const byCategory = await screen.findByRole('region', { name: en.summary.byCategory });
    const groupRow = within(byCategory).getAllByRole('listitem')[0];
    expect(groupRow).toHaveTextContent(
      `${en.common.wholeGroup}£ 120.00 of £ 100Budget £ 100 this month · £ 20.00 over`,
    );
    expect(groupRow).toHaveAttribute('data-budget', 'over');
    // The old Budget section is gone: budgets are set on the category pages (gap 97).
    expect(document.querySelector('details.budget')).toBeNull();
    // This year counts 12 × the monthly budget (user, 13 Dec).
    await userEvent.click(screen.getByRole('button', { name: en.summary.ranges.thisYear }));
    const yearRow = within(
      await screen.findByRole('region', { name: en.summary.byCategory }),
    ).getAllByRole('listitem')[0];
    expect(yearRow).toHaveTextContent(
      `${en.common.wholeGroup}£ 120 of £ 1,200Budget £ 100 a month × 12 · £ 1,080 left`,
    );

    // A category budget, from its page (board CategoryBudget).
    await router.navigate(`/more/categories/${PETS}`);
    await userEvent.click(await screen.findByRole('button', { name: /^Monthly budget/ }));
    sheet = screen.getByRole('dialog', { name: sh.title('Pets') });
    await userEvent.type(within(sheet).getByLabelText(en.common.amount), '200');
    await userEvent.click(within(sheet).getByRole('button', { name: sh.save }));
    expect(await screen.findByText(b.saved('Pets'))).toBeInTheDocument();
    await router.navigate('/summaries');
    expect(
      await within(await screen.findByRole('region', { name: en.summary.byCategory })).findByText(
        /£ 110\.00 left/,
      ),
    ).toBeInTheDocument();
    expect(document.querySelector('[style]')).toBeNull();

    // Removing the group budget takes its row away.
    await router.navigate('/more/categories');
    await userEvent.click(await screen.findByRole('button', { name: /^Whole group/ }));
    sheet = screen.getByRole('dialog', { name: en.common.groupBudget });
    await userEvent.click(within(sheet).getByRole('button', { name: en.common.remove }));
    expect(await screen.findByText(b.cleared(en.common.wholeGroup))).toBeInTheDocument();
    await router.navigate('/summaries');
    const after = await screen.findByRole('region', { name: en.summary.byCategory });
    await waitFor(() => expect(within(after).queryByText(en.common.wholeGroup)).toBeNull());
  });

  it('shows budget events in the activity log', () => {
    const log = new LogBuilder();
    log.createGroup(['Ana']);
    const id = budgetEntityId(log.groupId, null);
    log.add({
      type: 'budget.set',
      entity_type: 'budget',
      entity_id: id,
      payload: { category_id: null, amount: 50_000 },
      base_version: 0,
    });
    log.add({
      type: 'budget.set',
      entity_type: 'budget',
      entity_id: id,
      payload: { category_id: null, amount: 60_000 },
    });
    log.add({ type: 'budget.cleared', entity_type: 'budget', entity_id: id, payload: {} });
    const model = buildActivity({ groupId: log.groupId, events: log.events, outbox: [] });
    const sentences = model.entries.map((e) => e.sentence);
    expect(sentences).toContain(b.activity.set('Ana', en.common.wholeGroup));
    expect(sentences).toContain(b.activity.cleared('Ana', en.common.wholeGroup));
    const edit = model.entries.find((e) => e.lines.some((l) => l.includes('£\u202f600.00')));
    expect(edit?.lines.join(' ')).toContain('£\u202f500.00');
  });
});
