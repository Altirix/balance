import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect } from 'vitest';
import { en } from '../src/i18n/en';
import { addEveryoneToSplit, expectHeading } from './helpers';

/** The words of the Scanned receipt screen (boards ScanItemsList, ScanItemsClear). */
export const sc = en.scan.scanned;
const item = en.sheets.item;

/** Waits for the Scanned receipt screen. */
export function expectScanned(): Promise<void> {
  return expectHeading({ level: 1, name: sc.title });
}

/** The Items card of the screen. */
export function itemsCard(): HTMLElement {
  return screen.getByRole('region', { name: new RegExp(`^${sc.items}`) });
}

/** The rows of the Items card, as their names read: "Tea ×2 5.00". */
export function itemRowNames(): string[] {
  return itemRows().map(rowName);
}

/** The rows whose item is described with `flag`, as `itemRowNames` reads them. */
export function flaggedRowNames(flag: string): string[] {
  return itemRows()
    .filter((row) => within(row).queryByRole('button', { description: flag }) !== null)
    .map(rowName);
}

function itemRows(): HTMLElement[] {
  return [...itemsCard().querySelectorAll<HTMLElement>('.items-view__item')];
}

function rowName(row: HTMLElement): string {
  return ['.items-view__name', '.items-view__price']
    .map((part) => row.querySelector(part)?.textContent ?? '')
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The open item sheet (board ScanItemsSheet). */
export function itemSheet() {
  return within(screen.getByRole('dialog', { name: item.title }));
}

/** Opens the item whose row starts with `name`. */
export async function openItem(name: string, user = userEvent.setup()) {
  const row = itemRows().find((b) => rowName(b).startsWith(name));
  if (row === undefined) throw new Error(`no item ${name}`);
  // Its name starts with the word on it.
  await user.click(within(row).getByText(en.common.edit));
  return itemSheet();
}

/** Closes the open item sheet. */
export async function closeItem(user = userEvent.setup()): Promise<void> {
  await user.click(itemSheet().getByRole('button', { name: en.common.done }));
}

/** The footer line: "Items £ 8.40 · receipt total £ 8.40". */
export function footerText(): string {
  const button = screen.getByRole('button', { name: sc.use });
  return button.previousElementSibling?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

/** "Use these items": up to Add expense with the items on the Items tab. */
export async function useItems(user = userEvent.setup()): Promise<void> {
  await user.click(screen.getByRole('button', { name: sc.use }));
  await expectHeading({ level: 1, name: en.expenses.form.titleAdd });
}

/**
 * "Use these items", then saves the form with this description, split equally (the items stay
 * on the expense with any split).
 */
export async function saveScanned(title: string, user = userEvent.setup()): Promise<void> {
  await useItems(user);
  await user.type(screen.getByLabelText(en.common.description), title);
  await user.click(screen.getByRole('tab', { name: en.expenses.methods.equal }));
  await addEveryoneToSplit(user);
  await user.click(screen.getByRole('button', { name: en.expenses.form.save }));
}

/** Renames the first item of the Scanned receipt, in its sheet. */
export async function renameFirst(name: string, user = userEvent.setup()): Promise<void> {
  await openItem(itemRowNames()[0] ?? '', user);
  const field = itemSheet().getByRole('textbox', { name: item.name });
  await user.clear(field);
  await user.type(field, name);
  await closeItem(user);
}

/** Back from the form step to the Scanned receipt. */
export async function backToScanned(user = userEvent.setup()): Promise<void> {
  await user.click(screen.getByRole('button', { name: en.common.back }));
  await expectScanned();
}

/** Gives every item to you, the one chosen at first, then "Use these items" and saves. */
export async function saveScannedAsItems(title: string, user = userEvent.setup()): Promise<void> {
  const rows = itemRows();
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) await user.click(row.querySelector('.items-view__line') ?? row);
  await useItems(user);
  await user.type(screen.getByLabelText(en.common.description), title);
  await user.click(screen.getByRole('button', { name: en.expenses.form.save }));
}

/** The Receipt card's Photos row (board ScanItemsList), or null while no photo is in memory. */
export function photosRow(): HTMLElement | null {
  return screen.queryByRole('button', { name: new RegExp(`^${sc.photos}\\d`) });
}

/** Opens the Photos sheet on photo `n` (from 1) and gives its queries. */
export async function openPhotos(n = 1, user = userEvent.setup()) {
  const row = photosRow();
  if (row === null) throw new Error('no Photos row');
  await user.click(row);
  const sheet = within(screen.getByRole('dialog', { name: en.attachments.section.title }));
  for (let i = 1; i < n; i += 1)
    await user.click(sheet.getByRole('button', { name: en.common.next }));
  return sheet;
}

/** Opens the Photos sheet on photo `n` and taps Remove. */
export async function removePhotoN(n: number, user = userEvent.setup()): Promise<void> {
  const sheet = await openPhotos(n, user);
  await user.click(sheet.getByRole('button', { name: en.attachments.viewer.remove }));
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The sentence of the red total card (board ScanItemsFlags), such as "£ 1.00 more than the
 * receipt.", with spaces made plain. Null when the items add up to the printed total.
 */
export function totalCheckSentence(): string | null {
  const ends = [sc.totalCheck.more(''), sc.totalCheck.less('')].map((e) => escape(e.trim()));
  const found = screen.queryByText(new RegExp(`(${ends.join('|')})`));
  return found === null ? null : (found.textContent ?? '').replace(/\s+/g, ' ').trim();
}
