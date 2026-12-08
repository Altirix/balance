import { budgetEntityId, type ProjectionState } from '@balance/core';
import { categoryById, newId } from '@balance/schema';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { buildActivity } from '../src/features/activity/build';
import { wholeMonthOf } from '../src/features/budget';
import {
  categoryNameProblem,
  categoryOptions,
  quickCategoryIds,
  DEFAULT_CUSTOM_ICON,
} from '../src/features/categories';
import { dateInZone } from '../src/group/events';
import { en } from '../src/i18n/en';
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

  it('pick the quick categories: the latest ones of the member, then the first defaults', () => {
    const expense = (id: string, date: string, cat: string, payer: string, deleted = false) => ({
      id,
      lastSeq: 1,
      deleted,
      data: { expense_date: date, category_id: cat, payers: [{ member_id: payer }] },
    });
    const food = categoryById('food').entityId;
    const rent = categoryById('rent').entityId;
    const withExpenses = {
      ...state,
      expenses: {
        a: expense('a', '2026-01-01', food, 'me'),
        b: expense('b', '2026-02-01', live, 'me'),
        c: expense('c', '2026-03-01', rent, 'other'),
        d: expense('d', '2026-04-01', rent, 'me', true),
        e: expense('e', '2026-05-01', old, 'me'),
        f: expense('f', '2026-02-02', live, 'me'),
      },
    } as unknown as Pick<ProjectionState, 'categories' | 'expenses'>;
    const options = categoryOptions(withExpenses, old);
    const ids = quickCategoryIds(withExpenses, 'me', options, 4);
    // Newest first, each once; the archived and deleted ones and other members' are skipped.
    expect(ids.slice(0, 2)).toEqual([live, food]);
    expect(ids).toHaveLength(4);
    expect(ids).not.toContain(old);
    // Nobody's history: the first defaults.
    const none = quickCategoryIds({ expenses: {} }, 'me', options, 3);
    expect(none).toEqual(options.slice(0, 3).map((o) => o.id));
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
  it('adds, renames, and archives a custom category; the expense form follows', async () => {
    await seedBalancesGroup({ names: ['Ana', 'Ben'] });
    const router = renderAt('/more/categories');
    expect(await screen.findByText(c.customEmpty)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: c.add }));
    await userEvent.type(screen.getByLabelText(c.name), 'Food');
    expect(screen.getByText(c.errorDuplicate)).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText(c.name));
    await userEvent.type(screen.getByLabelText(c.name), 'Pets');
    await userEvent.click(screen.getByRole('button', { name: c.save }));
    expect(await screen.findByText(c.added('Pets'))).toBeInTheDocument();
    // The notice comes when the event is stored; the list follows the group state, which is read
    // again from IndexedDB a moment later (useLiveQuery). So the list is waited for, not read at once.
    const list = await screen.findByRole('list', { name: c.customList });
    expect(await within(list).findByText(DEFAULT_CUSTOM_ICON)).toBeInTheDocument();

    await userEvent.click(await screen.findByRole('button', { name: c.edit('Pets') }));
    await userEvent.clear(screen.getByLabelText(c.name));
    await userEvent.type(screen.getByLabelText(c.name), 'Animals');
    await userEvent.clear(screen.getByLabelText(c.icon));
    await userEvent.type(screen.getByLabelText(c.icon), '🐾');
    await userEvent.click(screen.getByRole('button', { name: c.save }));
    expect(await screen.findByText(c.saved('Animals'))).toBeInTheDocument();

    await router.navigate('/group/add');
    await userEvent.click(await screen.findByRole('button', { name: /^Category: .*, change$/ }));
    expect(await screen.findByRole('radio', { name: 'Animals' })).toBeInTheDocument();

    await router.navigate('/more/categories');
    await userEvent.click(await screen.findByRole('button', { name: c.edit('Animals') }));
    await userEvent.click(await screen.findByRole('button', { name: c.archive('Animals') }));
    await userEvent.click(screen.getByRole('button', { name: c.confirmYes }));
    expect(await screen.findByText(c.archived('Animals'))).toBeInTheDocument();
    const archived = await screen.findByRole('list', { name: c.archivedList });
    expect(await within(archived).findByText(/Animals/)).toBeInTheDocument();

    await router.navigate('/group/add');
    await userEvent.click(await screen.findByRole('button', { name: /^Category: .*, change$/ }));
    await screen.findByRole('radio', { name: 'Food' });
    expect(screen.queryByRole('radio', { name: 'Animals' })).not.toBeInTheDocument();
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

  it('sets a group budget and a category budget, states over budget in words, and clears', async () => {
    await seed();
    renderAt('/summaries');
    await screen.findByText('£120.00', { selector: 'p' });
    expect(screen.getByText(b.none)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: b.set }));
    await userEvent.click(screen.getByRole('button', { name: b.save }));
    expect(screen.getByText(b.errorAmount)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(b.amount), '100');
    await userEvent.click(screen.getByRole('button', { name: b.save }));
    expect(await screen.findByText(b.line('£120.00', '£100.00'))).toBeInTheDocument();
    expect(screen.getByText(/Over budget by £20\.00/)).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: b.barLabel(b.groupName, '£120.00', '£100.00') }),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: b.set }));
    await userEvent.selectOptions(screen.getByLabelText(b.scope), PETS);
    await userEvent.type(screen.getByLabelText(b.amount), '200');
    await userEvent.click(screen.getByRole('button', { name: b.save }));
    expect(await screen.findByText(b.line('£90.00', '£200.00'))).toBeInTheDocument();
    expect(screen.getByText(/£110\.00 left/)).toBeInTheDocument();
    expect(document.querySelector('[style]')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: b.clear(b.groupName) }));
    expect(await screen.findByText(b.cleared(b.groupName))).toBeInTheDocument();
    // The budget line follows the group state, read again a moment after the notice.
    await waitFor(() =>
      expect(screen.queryByText(b.line('£120.00', '£100.00'))).not.toBeInTheDocument(),
    );

    await userEvent.click(screen.getByRole('button', { name: en.summary.ranges.all }));
    expect(await screen.findByText(b.needMonth)).toBeInTheDocument();
    expect(screen.queryByText(b.line('£90.00', '£200.00'))).not.toBeInTheDocument();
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
    expect(sentences).toContain(b.activity.set('Ana', b.groupName));
    expect(sentences).toContain(b.activity.cleared('Ana', b.groupName));
    const edit = model.entries.find((e) => e.lines.some((l) => l.includes('£600.00')));
    expect(edit?.lines.join(' ')).toContain('£500.00');
  });
});
