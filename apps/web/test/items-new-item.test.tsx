import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { en } from '../src/i18n/en';
import { itemSheet, openEmptyItemEditor, typeItem } from './item-editor-support';

const it_ = en.sheets.items;
const item = en.sheets.item;

/** Whether Assign items lists a row for the item. */
function listed(name: string): boolean {
  return screen.queryByRole('button', { name: new RegExp(`^${name}, `) }) !== null;
}

describe('Assign items: the name of an item', () => {
  async function openPizza(user: ReturnType<typeof userEvent.setup>) {
    await openEmptyItemEditor(user);
    await typeItem('Pizza', '30.00', user);
    await user.click(screen.getByRole('button', { name: it_.editName('Pizza') }));
    return within(itemSheet());
  }

  it('is copied with one tap', async () => {
    const user = userEvent.setup();
    const sheet = await openPizza(user);
    await user.click(sheet.getByRole('button', { name: item.copyName }));
    expect(await sheet.findByText(item.copied)).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe('Pizza');
  });

  it('says so when the browser refuses to copy', async () => {
    const user = userEvent.setup();
    const sheet = await openPizza(user);
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('refused'));
    await user.click(sheet.getByRole('button', { name: item.copyName }));
    expect(await sheet.findByText(item.copyFailed)).toBeVisible();
  });
});

describe('Assign items: a new item', () => {
  it('joins the list only once Save item is pressed', async () => {
    const user = userEvent.setup();
    await openEmptyItemEditor(user);
    await typeItem('Pizza', '30.00', user);

    await user.click(screen.getByRole('button', { name: it_.add }));
    const sheet = within(itemSheet());
    await user.type(sheet.getByLabelText(item.name), 'Salad');
    await user.type(sheet.getByLabelText(item.total), '10.00');
    expect(listed('Salad')).toBe(false);
    expect(screen.getByText(it_.count(1))).toBeVisible();

    await user.click(sheet.getByRole('button', { name: item.save }));
    expect(screen.queryByRole('dialog', { name: item.title })).toBeNull();
    expect(listed('Salad')).toBe(true);
    expect(screen.getByText(it_.count(2))).toBeVisible();
  });

  it('has Save item, not Delete item, and waits for a name and a price', async () => {
    const user = userEvent.setup();
    await openEmptyItemEditor(user);
    await user.click(screen.getByRole('button', { name: it_.add }));
    const sheet = within(itemSheet());
    expect(sheet.queryByRole('button', { name: item.delete })).toBeNull();
    const save = sheet.getByRole('button', { name: item.save });
    expect(save).toBeDisabled();
    await user.type(sheet.getByLabelText(item.name), 'Salad');
    expect(save).toBeDisabled();
    await user.type(sheet.getByLabelText(item.total), '10.00');
    expect(save).toBeEnabled();
  });

  it('is dropped when closed without saving', async () => {
    const user = userEvent.setup();
    await openEmptyItemEditor(user);
    await user.click(screen.getByRole('button', { name: it_.add }));
    const sheet = within(itemSheet());
    await user.type(sheet.getByLabelText(item.name), 'Salad');
    await user.type(sheet.getByLabelText(item.total), '10.00');
    await user.click(sheet.getByRole('button', { name: en.common.cancel }));
    expect(screen.queryByRole('dialog', { name: item.title })).toBeNull();
    expect(listed('Salad')).toBe(false);
    expect(screen.getByText(it_.count(0))).toBeVisible();
  });

  it('keeps Delete item on an item already in the list', async () => {
    const user = userEvent.setup();
    await openEmptyItemEditor(user);
    await typeItem('Pizza', '30.00', user);
    await user.click(screen.getByRole('button', { name: it_.editName('Pizza') }));
    const sheet = within(itemSheet());
    expect(sheet.getByRole('button', { name: item.delete })).toBeVisible();
    expect(sheet.queryByRole('button', { name: item.save })).toBeNull();
  });
});
