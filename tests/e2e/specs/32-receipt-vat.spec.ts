import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import {
  expectBalances,
  expenseRow,
  openTab,
  pill,
  showBalances,
  startFlat,
  receiptLine,
} from '../support/app.ts';
import {
  expectScanned,
  openScannedItem,
  scannedFooter,
  scannedLines,
  useTheseItems,
} from '../support/scanned.ts';
import { expect, test } from '../support/fixtures.ts';

/** One real receipt image of the fixtures. The fake model ignores the pixels. */
const IMAGE = fileURLToPath(
  new URL('../../fixtures/receipts/images/cafe-eur.webp', import.meta.url),
);

/**
 * What the fake model answers for a small warehouse receipt: prices before VAT, each line with
 * its VAT code, a coupon right after the shampoo, and the VAT table at the end.
 *   Z: chicken 10.00, bread 4.00                      net 14.00, VAT 0.00
 *   A: batteries 8.00, shampoo 6.00 less coupon 1.00  net 13.00, VAT 2.60
 * Total before VAT 27.00, VAT 2.60, total to pay 29.60.
 */
const MODEL_ANSWER = JSON.stringify({
  currency: 'GBP',
  items: [
    { name: 'Chicken', quantity: 1, unit_price: '10.00', line_price: '10.00', tax_code: 'Z' },
    { name: 'Bread', quantity: 1, unit_price: '4.00', line_price: '4.00', tax_code: 'Z' },
    { name: 'Batteries', quantity: 1, unit_price: '8.00', line_price: '8.00', tax_code: 'A' },
    { name: 'Shampoo', quantity: 1, unit_price: '6.00', line_price: '6.00', tax_code: 'A' },
    { name: 'Shampoo coupon', quantity: 1, unit_price: '1.00', line_price: '-1.00', tax_code: 'A' },
  ],
  tax: '2.60',
  tip: null,
  discount: null,
  total: '29.60',
  tax_included: false,
  tax_summary: [
    { code: 'A', rate: '20', net: '13.00', tax: '2.60' },
    { code: 'Z', rate: '0', net: '14.00', tax: '0.00' },
  ],
  item_count: 4,
  savings: '1.00',
});

// The fake scan of the harness is one switch for all phones, so this file runs one test at a time.
test.describe.configure({ mode: 'serial' });

/** Chooses the member whose items the next taps set. */
async function choose(page: Page, member: string): Promise<void> {
  await page
    .getByRole('group', { name: 'Choosing items for' })
    .getByRole('button', { name: member })
    .click();
}

test('a receipt with VAT codes: scanned, assigned, and a member of zero rated lines owes no VAT', async ({
  newDevice,
  watch,
  setScan,
}) => {
  await setScan({ on: true, answer: MODEL_ANSWER });
  const { a } = await startFlat(newDevice, watch);
  const page = a.page;

  await openTab(page, 'Expenses');
  await page
    .getByRole('link', { name: /^Add (the first )?expense$/ })
    .first()
    .click();
  await page.getByRole('link', { name: 'Scan receipt' }).click();
  // External LLM only: turn it on, then turn on-device OCR off.
  await page.getByRole('button', { name: 'External LLM' }).click();
  await page.getByRole('button', { name: 'On-device OCR' }).click();
  await page.getByTestId('scan-file-input').setInputFiles(IMAGE);
  await expectScanned(page);

  // The coupon sits on its item: four rows, not five. Each item keeps its tax code.
  expect((await scannedLines(page)).map((l) => l.name)).toEqual([
    'Chicken',
    'Bread',
    'Batteries',
    'Shampoo',
  ]);
  const shampoo = await openScannedItem(page, 'Shampoo');
  await expect(shampoo.getByRole('textbox', { name: 'Discount' })).toHaveValue('1.00');
  await expect(shampoo.getByRole('textbox', { name: 'Total' })).toHaveValue('5.00');
  // The Tax row shows the rate of the line's code: A is 20%, Z is 0%.
  await expect(shampoo.getByLabel('Tax')).toHaveText('20%');
  await shampoo.getByRole('button', { name: 'Done' }).click();
  const chicken = await openScannedItem(page, 'Chicken');
  await expect(chicken.getByLabel('Tax')).toHaveText('0%');
  await chicken.getByRole('button', { name: 'Done' }).click();

  // Everything adds up: no total card, and the footer shows both totals.
  await expect(page.locator('.total-check')).toHaveCount(0);
  await expect(scannedFooter(page)).toHaveText('Items £\u202f29.60 · receipt total £\u202f29.60');

  // Saved open, then assigned from the list.
  await useTheseItems(page);
  await page.getByLabel('Description').fill('Warehouse run');
  await page.getByRole('button', { name: 'Save expense' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Expenses' })).toBeVisible();
  await expenseRow(page, 'Warehouse run').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Assign items' })).toBeVisible();

  // Assign: what the taker pays, VAT in small text, the coupon, and no tax on a Z line.
  await expect(receiptLine(page, 'Batteries')).toHaveAccessibleName(
    'Batteries, £ 9.60, no one yet, incl. £ 1.60 tax (A)',
  );
  await expect(receiptLine(page, 'Shampoo')).toHaveAccessibleName(
    'Shampoo, £ 6.00, no one yet, £ 6.00, coupon -£ 1.00, incl. £ 1.00 tax (A)',
  );
  await expect(receiptLine(page, 'Chicken')).toHaveAccessibleName(
    'Chicken, £ 10.00, no one yet, no tax (Z)',
  );

  // Ana takes only zero rated lines. Ben takes the two A lines.
  await receiptLine(page, 'Chicken').click();
  await receiptLine(page, 'Bread').click();
  await choose(page, 'Ben');
  await receiptLine(page, 'Batteries').click();
  await receiptLine(page, 'Shampoo').click();
  await expect(page.getByText('All items are assigned. This receipt counts.')).toBeVisible();

  const region = page.getByRole('region', { name: 'Each member total' });
  const ana = region.getByRole('listitem').filter({ hasText: 'Ana' });
  const ben = region.getByRole('listitem').filter({ hasText: 'Ben' });
  await expect(ana).toContainText('Net £ 14.00, Tax £ 0.00');
  await expect(ana).toContainText('£ 14.00');
  await expect(ben).toContainText('Net £ 13.00, Tax £ 2.60');
  await expect(ben).toContainText('£ 15.60');
  await expect(region.getByRole('listitem').filter({ hasText: 'Receipt total' })).toContainText(
    '£ 29.60',
  );

  // Balances: Ana paid 29.60 and owes 14.00, so Ben owes her 15.60.
  await expect(pill(page)).toHaveText('Synced');
  await showBalances(page);
  await expectBalances(page, { Ana: 1560, Ben: -1560, Chloe: 0 });

  // The detail lists the code of each item and the coupon.
  await openTab(page, 'Expenses');
  await expenseRow(page, 'Warehouse run').click();
  const notes = page.getByTestId('receipt-line-tax');
  await expect(notes).toHaveCount(4);
  await expect(notes.nth(0)).toHaveText('Tax code Z, 0%');
  await expect(notes.nth(3)).toHaveText('Tax code A, 20%, Coupon -£ 1.00');
});
