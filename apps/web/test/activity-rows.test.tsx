import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { en } from '../src/i18n/en';
import { sentenceParts } from '../src/screens/activity/ActivityRow';
import { activityRows, entryOf, feedList } from './activity-support';
import { LogBuilder } from './activity-seed';
import { resetAll } from './helpers';

const a = en.activity;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2025-12-02T12:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  await resetAll();
});

function renderActivity() {
  render(<App router={createMemoryRouter(routes, { initialEntries: ['/activity'] })} />);
}

/** Groceries by Ben for Ana and Ben, a payment Chloe recorded, one Ben recorded for her,
 * an edit of Dinner and a deleted Taxi. */
async function rowsLog() {
  const log = new LogBuilder();
  log.createGroup();
  log.expense('Groceries', 4800, 'Ben', ['Ana', 'Ben'], {
    author: log.id('Ben'),
    ts: '2025-11-22T10:00:00.000Z',
  });
  log.expense('Lunch', 3000, 'Ana', ['Ana', 'Ben', 'Chloe'], { ts: '2025-11-22T10:30:00.000Z' });
  log.settlement('Chloe', 'Ana', 2000, { author: log.id('Chloe'), ts: '2025-11-23T10:00:00.000Z' });
  log.settlement('Chloe', 'Ben', 1500, { author: log.id('Ben'), ts: '2025-11-23T11:00:00.000Z' });
  const dinner = log.expense('Dinner', 6000, 'Ana', ['Ana', 'Ben'], {
    ts: '2025-11-24T09:00:00.000Z',
  });
  log.add({
    type: 'expense.updated',
    entity_type: 'expense',
    entity_id: dinner.entity_id,
    author: log.id('Ben'),
    payload: log.expensePayload('Dinner', 6400, 'Ana', ['Ana', 'Ben'], 3200),
    ts: '2025-11-24T10:00:00.000Z',
  });
  const taxi = log.expense('Taxi', 2000, 'Ana', ['Ana', 'Ben'], { ts: '2025-11-25T09:00:00.000Z' });
  log.add({
    type: 'expense.deleted',
    entity_type: 'expense',
    entity_id: taxi.entity_id,
    payload: {},
    ts: '2025-11-25T10:00:00.000Z',
  });
  await log.save();
}

describe('activity sentence', () => {
  it('sets the author and the subject in bold, and keeps the rest plain', () => {
    expect(sentenceParts('Ines edited Pastéis de nata', 'Ines', 'Pastéis de nata')).toEqual([
      { text: 'Ines', strong: true },
      { text: ' edited ', strong: false },
      { text: 'Pastéis de nata', strong: true, subject: true },
    ]);
    expect(sentenceParts('Jonas joined the group', 'You', 'Jonas')).toEqual([
      { text: 'Jonas', strong: true, subject: true },
      { text: ' joined the group', strong: false },
    ]);
    expect(sentenceParts('Jonas recorded a payment', 'Jonas', null)).toEqual([
      { text: 'Jonas', strong: true },
      { text: ' recorded a payment', strong: false },
    ]);
    // A name that is not in the sentence leaves it whole and plain.
    expect(sentenceParts('Someone did it', 'Ana', 'Rent')).toEqual([
      { text: 'Someone did it', strong: false },
    ]);
  });
});

describe('activity rows (boards Activity, ActivityUndo, ActivityStates)', () => {
  it('shows the facts of a new expense and payment on one mono line with the time', async () => {
    await rowsLog();
    renderActivity();
    const list = await feedList();
    const groceries = entryOf(list, 'Ben added Groceries');
    expect(groceries).toHaveTextContent('£ 48.00 · split 2 ways · 10:00');
    // The bold name is the link to the expense (gap 89).
    expect(within(groceries).getByText('Groceries').tagName).toBe('A');
    // Everyone shares Lunch, so the row does not count them.
    expect(entryOf(list, 'You added Lunch')).toHaveTextContent('£ 30.00 · 10:30');
    expect(entryOf(list, 'Chloe recorded a payment')).toHaveTextContent('£ 20.00 to Ana · 10:00');
    expect(entryOf(list, 'Ben recorded a payment')).toHaveTextContent(
      '£ 15.00 from Chloe to Ben · 11:00',
    );
  });

  it('previews an edit as the old value struck through, then the new one', async () => {
    await rowsLog();
    renderActivity();
    const row = entryOf(await feedList(), 'Ben edited Dinner');
    expect(row.querySelector('s')).toHaveTextContent('£ 60.00');
    expect(row).toHaveTextContent('£ 60.00 → £ 64.00 · 10:00');
    expect(within(row).getByText(a.meta.previewLabel('£ 60.00', '£ 64.00'))).toBeInTheDocument();
    // The bold name opens the expense (gap 89); the panel lists every change and the undo.
    expect(
      within(row).getByRole('link', { name: a.links.openExpense('Dinner') }),
    ).toHaveTextContent(/^Dinner$/);
    await userEvent.click(within(row).getByRole('button', { name: 'Ben edited Dinner' }));
    expect(within(row).getByText('Amount £ 60.00 → £ 64.00')).toBeVisible();
    expect(
      within(row).getByRole('button', { name: a.undo.actionLabel('Ben edited Dinner') }),
    ).toHaveTextContent(en.common.undoThisChange);
    expect(within(row).queryByText(a.panel.openExpense)).toBeNull();
  });

  it('offers Undo on the row of a delete, without opening it', async () => {
    await rowsLog();
    renderActivity();
    const row = entryOf(await feedList(), 'You deleted Taxi');
    // A round icon button (gap 90).
    const undo = within(row).getByRole('button', { name: a.undo.deleteLabel });
    expect(undo).toHaveClass('activity-row__undo');
    expect(undo).toHaveTextContent('');
  });

  it('shows each author with their avatar tone', async () => {
    await rowsLog();
    renderActivity();
    const list = await feedList();
    const tone = (sentence: string) =>
      entryOf(list, sentence).querySelector('.member-avatar')?.getAttribute('data-tone');
    // Join order: Ana 0, Ben 1, Chloe 2.
    expect(tone('You added Lunch')).toBe('0');
    expect(tone('Ben added Groceries')).toBe('1');
    expect(tone('Chloe recorded a payment')).toBe('2');
  });

  it('filters to the changes I made with Mine', async () => {
    await rowsLog();
    renderActivity();
    await feedList();
    await userEvent.click(screen.getByRole('button', { name: a.filters.mine }));
    const rows = activityRows(await feedList());
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((li) => li.textContent?.startsWith('AYou '))).toBe(true);
  });
});
