import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { newId } from '@balance/schema';
import { en } from '../src/i18n/en';
import { entryOf, feedList } from './activity-support';
import { outboxEvents } from './expenses-support';
import { resetAll } from './helpers';
import { renderAt } from './render-at';
import { world } from './world';

afterEach(resetAll);

/* Comments on an expense: the conversation on its page, the count on its row, its Activity rows. */

const c = en.expenses.comments;
const DINNER = newId();

/** Dinner, with a question by Ben and an answer by Ana, whose device this is. */
function talk() {
  const log = world();
  const [question, answer] = [newId(), newId()];
  log
    .expense({ id: DINNER, title: 'Dinner', amount: 6000, paidBy: 'Ana', split: ['Ana', 'Ben'] })
    // The later one reached the server first: the conversation goes by when it was written.
    .comment(DINNER, 'Only for you.', { id: answer, ts: '2025-09-02T10:05:00.000Z' })
    .comment(DINNER, 'Was the wine shared?', {
      id: question,
      author: 'Ben',
      ts: '2025-09-02T10:00:00.000Z',
    });
  return { log, question, answer };
}

const section = () => screen.findByRole('region', { name: c.title });

describe('comments on the expense page', () => {
  it('shows the conversation in the order it was written', async () => {
    await talk().log.save();
    renderAt(`/expenses/${DINNER}`);

    const messages = within(await section()).getAllByRole('listitem');

    expect(messages).toHaveLength(2);
    expect(messages[0]).toHaveTextContent(/Was the wine shared\?.*Ben/);
    expect(messages[1]).toHaveTextContent('You: Only for you.');
  });

  it('sends a comment as this member and empties the field', async () => {
    const g = await talk().log.save();
    renderAt(`/expenses/${DINNER}`);
    const field = within(await section()).getByRole('textbox', { name: c.add });

    await userEvent.type(field, '  Sorted, thanks  {Enter}');

    expect(await screen.findByText('Sorted, thanks')).toBeVisible();
    // The list shows the comment as soon as it is stored; the field empties when the save returns.
    await waitFor(() => expect(field).toHaveValue(''));
    expect((await outboxEvents()).map((e) => [e.type, e.payload])).toEqual([
      [
        'comment.added',
        expect.objectContaining({ expense_id: DINNER, member_id: g.ana, text: 'Sorted, thanks' }),
      ],
    ]);
  });

  it('does not send an empty comment', async () => {
    await talk().log.save();
    renderAt(`/expenses/${DINNER}`);
    const field = within(await section()).getByRole('textbox', { name: c.add });

    await userEvent.type(field, '   {Enter}');

    expect(screen.getByRole('button', { name: c.send })).toBeDisabled();
    expect(await outboxEvents()).toEqual([]);
  });

  it('deletes my own comment after asking, and offers no delete on others', async () => {
    const { log, answer } = talk();
    await log.save();
    renderAt(`/expenses/${DINNER}`);
    const mine = within(await section()).getByRole('button', { name: c.delete('Only for you.') });
    expect(screen.queryByRole('button', { name: c.delete('Was the wine shared?') })).toBeNull();

    await userEvent.click(mine);
    const sheet = await screen.findByRole('alertdialog', { name: c.confirmTitle });
    await userEvent.click(within(sheet).getByRole('button', { name: en.common.delete }));

    await waitFor(() => expect(screen.queryByText('Only for you.')).toBeNull());
    expect((await outboxEvents()).map((e) => [e.type, e.entity_id])).toEqual([
      ['comment.removed', answer],
    ]);
  });
});

describe('comments elsewhere', () => {
  it('counts the comments that are left on the expense row', async () => {
    const { log, question } = talk();
    log.add(question, 'comment.removed', 'comment', {}, { author: 'Ben' });
    await log.save();
    renderAt('/expenses');

    expect(await screen.findByRole('link', { name: /^Dinner.*, 1 comment$/ })).toBeVisible();
  });

  it('quotes a comment in Activity, but not one that was deleted', async () => {
    const { log, answer } = talk();
    log.add(answer, 'comment.removed', 'comment', {}, { author: 'Ana' });
    await log.save();
    renderAt('/activity');
    const list = await feedList();

    expect(entryOf(list, 'Ben commented on Dinner')).toHaveTextContent('“Was the wine shared?”');
    expect(entryOf(list, 'You deleted a comment on Dinner')).toBeVisible();
    expect(list).not.toHaveTextContent('Only for you.');
  });
});
