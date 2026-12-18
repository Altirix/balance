import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lineAfterDelete, type ItemLineDraft } from '../src/features/expenses/split-draft';
import { en } from '../src/i18n/en';
import { itemSheet, openEmptyItemEditor, typeItem } from './item-editor-support';

const it_ = en.sheets.items;

/** A window as wide as the desktop boards (every media query matches), or a phone. */
function windowWide(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

afterEach(() => vi.unstubAllGlobals());

function line(id: string): ItemLineDraft {
  return { id, name: id, price: '1.00', assignees: [] };
}

describe('lineAfterDelete', () => {
  const lines = [line('a'), line('b'), line('c')];

  it('opens the line after the deleted one', () => {
    expect(lineAfterDelete(lines, 'b')).toBe('c');
  });

  it('opens the line before when the last one goes', () => {
    expect(lineAfterDelete(lines, 'c')).toBe('b');
  });

  it('opens nothing when the only line goes, or the line is not in the list', () => {
    expect(lineAfterDelete([line('a')], 'a')).toBeNull();
    expect(lineAfterDelete(lines, 'z')).toBeNull();
  });
});

/** Assign items with Pizza, Salad and Chips typed in, and Salad open. */
async function saladOpen() {
  const user = userEvent.setup();
  await openEmptyItemEditor(user);
  await typeItem('Pizza', '30.00', user);
  await typeItem('Salad', '10.00', user);
  await typeItem('Chips', '4.00', user);
  await user.click(screen.getByRole('button', { name: it_.editName('Salad') }));
  return user;
}

async function deleteOpenItem(user: ReturnType<typeof userEvent.setup>) {
  await user.click(within(itemSheet()).getByRole('button', { name: en.sheets.item.delete }));
}

describe('Assign items: deleting an item', () => {
  it('opens the next item on a wide window, then the one before once the last goes', async () => {
    windowWide(true);
    const user = await saladOpen();
    await deleteOpenItem(user);
    expect(screen.queryByRole('button', { name: /^Salad, / })).toBeNull();
    expect(within(itemSheet()).getByLabelText(en.sheets.item.name)).toHaveValue('Chips');

    await deleteOpenItem(user);
    expect(within(itemSheet()).getByLabelText(en.sheets.item.name)).toHaveValue('Pizza');

    await deleteOpenItem(user);
    expect(screen.queryByRole('dialog', { name: en.sheets.item.title })).toBeNull();
    expect(screen.getByText(it_.count(0))).toBeVisible();
  });

  it('closes the sheet on a phone', async () => {
    windowWide(false);
    const user = await saladOpen();
    await deleteOpenItem(user);
    expect(screen.queryByRole('dialog', { name: en.sheets.item.title })).toBeNull();
    expect(screen.getByText(it_.count(2))).toBeVisible();
  });
});
