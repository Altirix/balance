import type { Page } from '@playwright/test';
import {
  enterReceiptByHand,
  escapeRegExp,
  openSplitOf,
  openTab,
  pill,
  startFlat,
  syncByReload,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

interface Line {
  name: string;
  price: string;
  members: string[];
}

/** The wireframe receipt (docs/img wf-split-editor). Tip 3.30 is split by item share. */
const RECEIPT: Line[] = [
  { name: 'Margherita', price: '11.00', members: ['Ana'] },
  { name: 'Pepperoni', price: '12.50', members: ['Ben'] },
  { name: 'Garlic bread', price: '4.50', members: ['Ana', 'Chloe'] },
  { name: 'Cola', price: '5.00', members: ['Ben', 'Chloe'] },
];

const SHARES = { Ana: '£14.58', Ben: '£16.50', Chloe: '£5.22' };

/** Taps each member's chip and then the line. */
async function assignLine(page: Page, line: Line): Promise<void> {
  for (const member of line.members) {
    await page
      .getByRole('group', { name: 'Assign to' })
      .getByRole('button', { name: member })
      .click();
    await page.getByRole('button', { name: new RegExp(`^${escapeRegExp(line.name)}, `) }).click();
  }
}

test('an item split saves the right shares and the other device sees them', async ({
  newDevice,
  watch,
}) => {
  const { a, b } = await startFlat(newDevice, watch);

  // The editor offers Equal, Shares, and Exact (D50). Items come from a receipt, here typed by
  // hand, and a saved receipt opens on its Item tab.
  await enterReceiptByHand(a.page, 'Pizza night', 'Ana', RECEIPT);
  await openSplitOf(a.page, 'Pizza night');
  await expect(a.page.getByRole('tab', { name: 'Item' })).toHaveAttribute('aria-selected', 'true');

  for (const line of RECEIPT) await assignLine(a.page, line);
  await a.page.getByLabel('Tip or service').fill('3.30');

  const owes = a.page.getByRole('region', { name: 'Each member owes' });
  for (const [member, amount] of Object.entries(SHARES)) {
    await expect(owes.getByRole('listitem').filter({ hasText: member })).toContainText(amount);
  }
  await expect(owes).toContainText('£36.30');
  await a.page.getByRole('button', { name: 'Apply split' }).click();

  // Applying sets the expense amount to the receipt total.
  await expect(a.page.getByLabel('Amount', { exact: true })).toHaveValue('36.30');
  await a.page.getByRole('button', { name: 'Save expense' }).click();
  // Saving an edit goes back to the expense.
  await expect(a.page.getByRole('heading', { level: 1, name: 'Pizza night' })).toBeVisible();
  await expect(pill(a.page)).toHaveText('Synced');

  await syncByReload(b.page);
  await openTab(b.page, 'Expenses');
  for (const device of [a, b]) {
    await openTab(device.page, 'Expenses');
    await device.page.getByRole('link', { name: /^Pizza night, £36\.30, / }).click();
    await expect(device.page.getByText('Item', { exact: true })).toBeVisible();
    const shares = device.page.getByRole('heading', { name: 'Shares' }).locator('+ ul');
    for (const [member, amount] of Object.entries(SHARES)) {
      await expect(shares.getByRole('listitem').filter({ hasText: member })).toContainText(amount);
    }
  }
});
