import type { Page } from '@playwright/test';
import {
  enterReceiptByHand,
  escapeRegExp,
  expectBalances,
  addReceiptExtra,
  chooseItemsFor,
  openSplitOf,
  openTab,
  pill,
  startFlat,
  syncByReload,
  whoHadWhat,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/** Ana had 30.00 and Ben had 10.00. The service charge is 4.00 (04 Algorithms 3.16). */
const LINES = [
  { name: 'Pizza', price: '30.00', member: 'Ana' },
  { name: 'Salad', price: '10.00', member: 'Ben' },
] as const;

/**
 * Adds an itemised takeaway with the service charge split by `mode`, checks what each member owes
 * on the form, and saves it. `payer` is the member for "One person".
 */
async function addTakeaway(
  page: Page,
  title: string,
  mode: 'Equally' | 'One person',
  owes: Record<string, string>,
  payer?: string,
): Promise<void> {
  // Items come from a receipt, here typed by hand.
  await enterReceiptByHand(page, title, 'Ana', LINES);
  await openSplitOf(page, title);
  for (const line of LINES) {
    await chooseItemsFor(page, line.member);
    await page.getByRole('button', { name: new RegExp(`^${escapeRegExp(line.name)}, `) }).click();
  }
  await addReceiptExtra(page, 'Service charge', '4.00');
  const choice = page.getByRole('group', { name: 'Split it' });
  await expect(choice.getByRole('button', { name: 'By item value' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  // At 320 px the choices fit the width.
  const box = await choice.boundingBox();
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await choice.getByRole('button', { name: mode }).click();
  if (payer !== undefined) {
    await page
      .getByRole('group', { name: 'Who pays it' })
      .getByRole('button', { name: payer, exact: true })
      .click();
  }
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  const list = whoHadWhat(page);
  for (const [member, amount] of Object.entries(owes)) {
    await expect(list.getByRole('listitem').filter({ hasText: member })).toContainText(amount);
  }
  await expect(page.getByLabel('Amount', { exact: true })).toHaveValue('44.00');
  await page.getByRole('button', { name: /^Save (expense|changes)$/ }).click();
  // Saving an edit goes back to the expense.
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}

test('a service charge split equally or by one person syncs to the other phone', async ({
  newDevice,
  watch,
}) => {
  const { a, b } = await startFlat(newDevice, watch);
  await a.page.setViewportSize({ width: 320, height: 700 });

  await addTakeaway(a.page, 'Takeaway', 'Equally', { Ana: '£ 32.00', Ben: '£ 12.00' });
  // Chloe had no item and pays the whole fee.
  await addTakeaway(
    a.page,
    'Delivery',
    'One person',
    { Ana: '£ 30.00', Ben: '£ 10.00', Chloe: '£ 4.00' },
    'Chloe',
  );
  await expect(pill(a.page)).toHaveText('Synced');

  await syncByReload(b.page);
  // Ana paid 88.00 and owes 62.00. Ben owes 22.00. Chloe owes 4.00.
  const expected = { Ana: 2600, Ben: -2200, Chloe: -400 };
  for (const device of [a, b]) {
    await openTab(device.page, 'Balances');
    await expectBalances(device.page, expected);
  }
  await openTab(b.page, 'Expenses');
  await b.page.getByRole('link', { name: /^Delivery, £\s44\.00, / }).click();
  const shares = b.page.getByRole('heading', { name: 'Shares' }).locator('+ ul');
  await expect(shares.getByRole('listitem').filter({ hasText: 'Chloe' })).toContainText('£ 4.00');
});
