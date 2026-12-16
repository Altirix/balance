import type { Page } from '@playwright/test';
import {
  addExpense,
  expectBalances,
  openTab,
  pill,
  startFlat,
  syncByReload,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/** The Dinner row of the Expenses list, not its refund rows (those show a minus amount). */
function dinnerRow(page: Page) {
  return page.getByRole('link', { name: /^Dinner, £\s60\.00, / });
}

/** Opens Dinner and saves a refund of `amount`, or of all that is left when it is null. */
async function refund(page: Page, amount: string | null, left: string): Promise<void> {
  await openTab(page, 'Expenses');
  await dinnerRow(page).click();
  await page
    .getByRole('group', { name: 'Expense actions' })
    .getByRole('link', { name: 'Refund' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Refund' })).toBeVisible();
  const field = page.getByLabel('Amount refunded');
  await expect(field).toHaveValue(left);
  if (amount !== null) await field.fill(amount);
  await page.getByRole('button', { name: 'Save refund' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Dinner' })).toBeVisible();
}

test('a partial and then a full refund of an expense, on two phones', async ({
  newDevice,
  watch,
}) => {
  const { a, b } = await startFlat(newDevice, watch);

  // The form has no "More options" row and no Refund switch any more.
  await openTab(a.page, 'Expenses');
  await a.page.getByRole('link', { name: 'Add the first expense' }).click();
  await expect(a.page.getByRole('button', { name: /More options/ })).toHaveCount(0);
  await expect(a.page.getByRole('switch', { name: 'Refund' })).toHaveCount(0);
  await a.page.getByRole('link', { name: 'Back', exact: true }).click();

  // Ana paid 60.00 for Ana, Ben, and Chloe.
  await addExpense(a.page, { title: 'Dinner', amount: '60.00' });
  await openTab(a.page, 'Balances');
  await expectBalances(a.page, { Ana: 4000, Ben: -2000, Chloe: -2000 });

  // 15.00 came back: a partial refund. The expense stays as it was.
  await refund(a.page, '15.00', '60.00');
  await expect(a.page.getByText('Partly refunded: £ 15.00 of £ 60.00')).toBeVisible();
  await expect(a.page.locator('.amount-hero__amount')).toContainText('£ 60.00');
  const refunds = a.page.getByRole('heading', { name: 'Refunds' }).locator('+ ul');
  await expect(refunds.getByRole('link')).toHaveText([/, £\s15\.00$/]);
  await openTab(a.page, 'Expenses');
  await expect(dinnerRow(a.page).getByText('part refunded')).toBeVisible();
  await expect(a.page.getByRole('link', { name: /^Refund: Dinner, -£\s15\.00, / })).toBeVisible();
  await openTab(a.page, 'Balances');
  await expectBalances(a.page, { Ana: 3000, Ben: -1500, Chloe: -1500 });
  await expect(pill(a.page)).toHaveText('Synced');

  // Ben's phone sees the same state and balances.
  await syncByReload(b.page);
  await openTab(b.page, 'Balances');
  await expectBalances(b.page, { Ana: 3000, Ben: -1500, Chloe: -1500 });
  await openTab(b.page, 'Expenses');
  await expect(dinnerRow(b.page).getByText('part refunded')).toBeVisible();

  // The rest came back too: a full refund brings every balance to 0.
  await refund(a.page, null, '45.00');
  await expect(a.page.locator('.detail-refund-state')).toHaveText('Refunded');
  await expect(
    a.page.getByRole('group', { name: 'Expense actions' }).getByRole('link', { name: 'Refund' }),
  ).toHaveCount(0);
  await openTab(a.page, 'Balances');
  await expectBalances(a.page, { Ana: 0, Ben: 0, Chloe: 0 });

  // The refund entry links back, and deleting it gives its amount back to refund.
  await openTab(a.page, 'Expenses');
  await a.page.getByRole('link', { name: /^Refund: Dinner, -£\s15\.00, / }).click();
  await expect(a.page.getByRole('link', { name: 'Refund of Dinner' })).toBeVisible();
  await a.page.getByRole('button', { name: 'Delete expense' }).click();
  await a.page.getByRole('button', { name: 'Yes, delete it' }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Expenses' })).toBeVisible();
  await dinnerRow(a.page).click();
  await expect(a.page.getByText('Partly refunded: £ 45.00 of £ 60.00')).toBeVisible();
  await expect(pill(a.page)).toHaveText('Synced');

  await syncByReload(b.page);
  await openTab(b.page, 'Balances');
  await expectBalances(b.page, { Ana: 1000, Ben: -500, Chloe: -500 });
});
