import type { Page } from '@playwright/test';
import {
  activityEntry,
  enterReceiptByHand,
  expectBalances,
  expenseRow,
  addReceiptExtra,
  chooseItemsFor,
  openSplitOf,
  openTab,
  pill,
  serverLog,
  showBalances,
  startFlat,
  receiptLine,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/** A dinner of four lines and a tip. Pizza is Ana's, Beer is shared, Salad and Water are Ben's. */
const LINES = [
  { name: 'Pizza', price: '12.00' },
  { name: 'Beer', price: '9.00' },
  { name: 'Salad', price: '6.00' },
  { name: 'Water', price: '2.00' },
];

/** What each member owes in the end: the tip of 2.00 is shared in proportion to the lines. */
const OWES = { Ana: '£ 17.64', Ben: '£ 13.36', total: '£ 31.00' };

const OPEN_TEXT = 'Open: 4 items have no one yet. This receipt does not count in balances yet.';
/** Every line has someone: the bar counts them all, and the open notice is gone. */
const COUNTED_TEXT = /^(\d+) of \1 items? assigned/;

/** Creates the dinner by hand, then puts every line on Ana in Assign items over the form. */
async function createDinner(page: Page): Promise<void> {
  await enterReceiptByHand(page, 'Dinner', 'Ana', LINES);
  await openSplitOf(page);
  await chooseItemsFor(page, 'Ana');
  for (const { name } of LINES) await receiptLine(page, name).click();
  await addReceiptExtra(page, 'Tip', '2.00');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByLabel('Amount', { exact: true })).toHaveValue('31.00');
  await page.getByRole('button', { name: /^Save (expense|changes)$/ }).click();
  // A new expense saves back to the list.
  await expect(page.getByRole('link', { name: /^Dinner, / })).toBeVisible();
  await openTab(page, 'Expenses');
  await expect(expenseRow(page, 'Dinner')).toBeVisible();
}

test('two phones assign items at the same time, and the receipt goes from open to counted', async ({
  newDevice,
  watch,
  apiUrl,
}) => {
  const { a, b, link } = await startFlat(newDevice, watch);
  await expect(pill(a.page)).toHaveText('Synced');

  // Ana saves the dinner. Then she opens it on the assign screen and clears her items, so the
  // receipt is open: nobody has any line yet.
  await createDinner(a.page);
  await expenseRow(a.page, 'Dinner').click();
  await a.page.getByRole('link', { name: 'Assign items' }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Assign items' })).toBeVisible();
  await expect(a.page.getByText(COUNTED_TEXT)).toBeVisible();
  await a.page.getByRole('button', { name: 'Clear my items' }).click();
  await expect(a.page.getByText(OPEN_TEXT)).toBeVisible();
  await expect(pill(a.page)).toHaveText('Synced');

  // Ben's phone shows the row with "Open receipt" and taps open the assign screen. The receipt
  // adds nothing to balances while it is open.
  await openTab(b.page, 'Expenses');
  const row = b.page.getByRole('link', { name: /^Dinner, .*Open receipt/ });
  await expect(row).toBeVisible({ timeout: 10_000 });
  await showBalances(b.page);
  await expectBalances(b.page, { Ana: 0, Ben: 0, Chloe: 0 });
  await openTab(b.page, 'Expenses');
  await row.click();
  await expect(b.page.getByRole('heading', { level: 1, name: 'Assign items' })).toBeVisible();
  await expect(b.page.getByText(OPEN_TEXT)).toBeVisible();
  await expect(b.page.getByText('I am choosing my items')).toBeVisible();

  // Both phones tap at once: different lines, and the same shared line (Beer).
  await Promise.all([
    (async () => {
      await receiptLine(a.page, 'Pizza').click();
      await receiptLine(a.page, 'Beer').click();
    })(),
    (async () => {
      await receiptLine(b.page, 'Salad').click();
      await receiptLine(b.page, 'Beer').click();
      await receiptLine(b.page, 'Water').click();
    })(),
  ]);

  // Each phone shows its own taps at once and the other phone's taps with no reload.
  const lines = {
    Pizza: 'Pizza, £ 12.00, Ana',
    Beer: 'Beer, £ 9.00, Ana and Ben',
    Salad: 'Salad, £ 6.00, Ben',
    Water: 'Water, £ 2.00, Ben',
  };
  for (const device of [a, b]) {
    for (const name of Object.values(lines)) {
      await expect(device.page.getByRole('button', { name, exact: true })).toBeVisible({
        timeout: 15_000,
      });
    }
    await expect(device.page.getByText(COUNTED_TEXT)).toBeVisible();
    await expect(device.page.getByText(OPEN_TEXT)).toHaveCount(0);
  }

  // Both phones show the same totals.
  const totals = [] as string[];
  for (const device of [a, b]) {
    const region = device.page.getByRole('region', { name: 'Each member total' });
    await expect(region).toContainText(OWES.total);
    await expect(region.getByRole('listitem').filter({ hasText: 'Ana' })).toContainText(OWES.Ana);
    await expect(region.getByRole('listitem').filter({ hasText: 'Ben' })).toContainText(OWES.Ben);
    totals.push(((await region.textContent()) ?? '').replace(/\s+/g, ' '));
  }
  expect(totals[0]).toBe(totals[1]);

  // Both phones show the same balances, and they sum to 0. Ana paid 31.00 and owes 17.64.
  await expect(pill(a.page)).toHaveText('Synced');
  await expect(pill(b.page)).toHaveText('Synced');
  for (const device of [a, b]) {
    await showBalances(device.page);
    await expectBalances(device.page, { Ana: 1336, Ben: -1336, Chloe: 0 });
  }

  // The row has no badge any more, and it opens the detail.
  await openTab(b.page, 'Expenses');
  await expect(expenseRow(b.page, 'Dinner')).not.toContainText('Open receipt');

  // The activity log shows one row for Ben's taps, not one for each tap.
  await openTab(b.page, 'Activity');
  await expect(activityEntry(b.page, 'You chose 3 items on Dinner')).toHaveCount(1);

  // The server took every tap as a plain event: no conflict flag.
  const taps = (await serverLog(apiUrl, link)).filter((e) => e.type === 'expense.items_assigned');
  expect(taps.length).toBeGreaterThanOrEqual(3);
  for (const tap of taps) expect((tap as unknown as { conflict: boolean }).conflict).toBe(false);
});
