import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '../src/i18n/en';
import { sentenceParts } from '../src/screens/activity/ActivityRow';
import { activityRows, entryOf, feedList } from './activity-support';
import { resetAll } from './helpers';
import { renderAt } from './render-at';
import { world } from './world';

const a = en.activity;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2025-12-02T12:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  await resetAll();
});

/** Groceries by Ben for Ana and Ben, a payment Chloe recorded, one Ben recorded for her,
 * an edit of Dinner and a deleted Taxi. */
async function rowsLog() {
  const log = world({ on: '2025-11-20' });
  log.expense({
    title: 'Groceries',
    amount: 4800,
    paidBy: 'Ben',
    split: ['Ana', 'Ben'],
    author: log.id('Ben'),
    ts: '2025-11-22T10:00:00.000Z',
  });
  log.expense({
    title: 'Lunch',
    amount: 3000,
    paidBy: 'Ana',
    split: ['Ana', 'Ben', 'Chloe'],
    ts: '2025-11-22T10:30:00.000Z',
  });
  log.settlement({
    from: 'Chloe',
    to: 'Ana',
    amount: 2000,
    author: log.id('Chloe'),
    ts: '2025-11-23T10:00:00.000Z',
  });
  log.settlement({
    from: 'Chloe',
    to: 'Ben',
    amount: 1500,
    author: log.id('Ben'),
    ts: '2025-11-23T11:00:00.000Z',
  });
  const dinner = log.expense({
    title: 'Dinner',
    amount: 6000,
    paidBy: 'Ana',
    split: ['Ana', 'Ben'],
    ts: '2025-11-24T09:00:00.000Z',
  }).last;
  log.add(
    dinner.entity_id,
    'expense.updated',
    'expense',
    log.expensePayload({ title: 'Dinner', amount: 6400, paidBy: 'Ana', split: ['Ana', 'Ben'] }),
    { author: log.id('Ben'), ts: '2025-11-24T10:00:00.000Z' },
  );
  const taxi = log.expense({
    title: 'Taxi',
    amount: 2000,
    paidBy: 'Ana',
    split: ['Ana', 'Ben'],
    ts: '2025-11-25T09:00:00.000Z',
  }).last;
  log.add(taxi.entity_id, 'expense.deleted', 'expense', {}, { ts: '2025-11-25T10:00:00.000Z' });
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
  it('shows the facts of a new expense and payment on one line, the amount at the end', async () => {
    await rowsLog();
    renderAt('/activity');
    const list = await feedList();
    const facts = (sentence: string) =>
      entryOf(list, sentence).querySelector('.activity-row__meta')?.textContent;
    const amount = (sentence: string) =>
      entryOf(list, sentence)
        .querySelector('.expense-row__amount')
        ?.textContent?.replace(/\s/g, ' ');

    expect(facts('Ben added Groceries')).toBe('split 2 ways · 10:00');
    expect(amount('Ben added Groceries')).toBe('£ 48.00');
    // The bold name is the link to the expense (gap 89).
    expect(within(entryOf(list, 'Ben added Groceries')).getByText('Groceries').tagName).toBe('A');
    // Everyone shares Lunch, so the row does not count them.
    expect(facts('You added Lunch')).toBe('10:30');
    expect(amount('You added Lunch')).toBe('£ 30.00');
    expect(facts('Chloe recorded a payment')).toBe('to Ana · 10:00');
    expect(amount('Chloe recorded a payment')).toBe('£ 20.00');
    expect(facts('Ben recorded a payment')).toBe('Chloe to Ben · 11:00');
    expect(amount('Ben recorded a payment')).toBe('£ 15.00');
  });

  it('previews an edit as the old value struck through, then the new one', async () => {
    await rowsLog();
    renderAt('/activity');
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
    renderAt('/activity');
    const row = entryOf(await feedList(), 'You deleted Taxi');
    // A round icon button (gap 90).
    const undo = within(row).getByRole('button', { name: a.undo.deleteLabel });
    expect(undo).toHaveClass('activity-row__undo');
    expect(undo).toHaveTextContent('');
  });

  it('leads with the tile of the expense or payment, else the author avatar', async () => {
    await rowsLog();
    renderAt('/activity');
    const list = await feedList();
    const lead = (sentence: string) =>
      entryOf(list, sentence).firstElementChild?.nextElementSibling;

    // The same tiles as the Expenses list: the category, or the payment mark in the group tone.
    expect(lead('Ben added Groceries')).toHaveClass('cat-tile');
    expect(lead('Chloe recorded a payment')).toHaveAttribute('data-tone', 'group');
    // Anything else shows who made it, in their tone (join order: Ana 0).
    expect(
      entryOf(list, 'You created the group Flat 12').querySelector('.member-avatar'),
    ).toHaveAttribute('data-tone', '0');
  });

  it('filters to the changes I made with Mine', async () => {
    await rowsLog();
    renderAt('/activity');
    const before = activityRows(await feedList()).length;
    await userEvent.click(screen.getByRole('searchbox', { name: en.search.lists.activity.label }));
    await userEvent.click(screen.getByRole('button', { name: en.search.panel.mine }));
    await waitFor(async () => expect(activityRows(await feedList()).length).toBeLessThan(before));
    const rows = activityRows(await feedList());
    expect(rows.length).toBeGreaterThan(0);
    const sentences = rows.map((li) => li.querySelector('.activity-row__sentence')?.textContent);
    expect(sentences.every((text) => text?.startsWith('You '))).toBe(true);
  });
});
