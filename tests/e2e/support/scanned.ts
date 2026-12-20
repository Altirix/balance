import { expect, type Locator, type Page } from '@playwright/test';
import { escapeRegExp } from './app.ts';

/*
 * The Scanned receipt screen after a scan (board ScanItemsList), its item sheet, and the form
 * step that "Use these items" opens (board ScanItemsForm).
 */

/** Waits for the Scanned receipt screen. A reading on the device may take a while. */
export async function expectScanned(page: Page, timeout?: number): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name: 'Scanned receipt' })).toBeVisible(
    timeout === undefined ? undefined : { timeout },
  );
}

/** The item rows of the Items card. */
export function scannedRows(page: Page): Locator {
  return page.locator('button.scanned__row');
}

/** Opens the item whose row starts with `name` in its sheet (board ScanItemsSheet). */
export async function openScannedItem(page: Page, name: string): Promise<Locator> {
  await scannedRows(page)
    .filter({ hasText: new RegExp(`^${escapeRegExp(name)}`) })
    .first()
    .click();
  return page.getByRole('dialog', { name: 'Item' });
}

/** "Use these items": Add expense with the items on the Items tab. */
export async function useTheseItems(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Use these items' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'New expense' })).toBeVisible();
}

/** In the form step: Assign items, every item to the member chosen first (you), then Done. */
async function assignAllToMe(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Open items' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Assign items' })).toBeVisible();
  const lines = page.locator('button.items-view__line');
  // Tap each row by its tick: the name and price on the row open the item instead.
  for (let i = 0; i < (await lines.count()); i += 1) {
    await lines.nth(i).click({ position: { x: 12, y: 12 } });
  }
  await page.getByRole('button', { name: 'Done' }).click();
}

/** From the Scanned receipt: Use these items, a description, everything to you, and Save. */
export async function saveScanned(page: Page, title: string): Promise<void> {
  await useTheseItems(page);
  await page.getByLabel('Description').fill(title);
  await assignAllToMe(page);
  await page.getByRole('button', { name: 'Save expense' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Expenses' })).toBeVisible();
}

/** One item row as read: its name (without "×n"), its quantity ('' for one) and its price. */
export interface ScannedLine {
  name: string;
  quantity: string;
  price: string;
}

/** Each item row's name, quantity and price. */
export async function scannedLines(page: Page): Promise<ScannedLine[]> {
  return scannedRows(page).evaluateAll((rows) =>
    rows.map((row) => {
      const nameLine = row.querySelector('.split-line__name');
      const name = nameLine?.firstChild?.textContent ?? '';
      const quantity = /×\s*(\d+)\s*$/.exec(nameLine?.textContent ?? '')?.[1] ?? '';
      const price = row.querySelector('.scanned__price')?.textContent ?? '';
      return { name: name.trim(), quantity: quantity.replace(/[^\d]/g, ''), price: price.trim() };
    }),
  );
}

/** "Clear all", then yes: the scan starts again, ready for the next file. */
export async function clearAll(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Clear all' }).click();
  await page.getByRole('button', { name: 'Yes, clear all' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Read a receipt' })).toBeVisible();
}

/** The Receipt card, named for how it was read: "Receipt · read with on-device OCR". */
export function receiptCard(page: Page): Locator {
  return page.getByRole('region', { name: /^Receipt · / });
}

/** The footer line over "Use these items": "Items £ 6.00 · receipt total £ 6.00". */
export function scannedFooter(page: Page): Locator {
  // With a gap, the red total card's first line names both totals in place of the summary.
  return page.locator('.scanned :is(.form-actions__summary, .total-check__head)');
}

/** Renames the first item in its sheet. */
export async function renameFirstItem(page: Page, name: string): Promise<void> {
  await scannedRows(page).first().click();
  const sheet = page.getByRole('dialog', { name: 'Item' });
  await sheet.getByLabel('Item name').fill(name);
  await sheet.getByRole('button', { name: 'Done' }).click();
}

/** The Receipt card's Photos row ("Photos · 3 photos"), shown while the photos can change. */
export function photosRow(page: Page): Locator {
  return receiptCard(page).getByRole('button', { name: /^Photos\s*\d/ });
}

/** Opens the Photos sheet (board ScanItemsPhotos) on photo `n`, from 1. */
export async function openPhotos(page: Page, n = 1): Promise<Locator> {
  await photosRow(page).click();
  const sheet = page.getByRole('dialog', { name: 'Photos' });
  for (let i = 1; i < n; i += 1) await sheet.getByRole('button', { name: 'Next' }).click();
  return sheet;
}
