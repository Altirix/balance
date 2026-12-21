import type { Page } from '@playwright/test';
import {
  addEveryoneToSplit,
  addExpense,
  expectBalances,
  expenseRow,
  openTab,
  pickFormDate,
  pill,
  startFlat,
  syncByReload,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/** Calendar date of the device, as YYYY-MM-DD. The group uses the zone of the device. */
async function todayOn(page: Page): Promise<string> {
  return page.evaluate(() => new Intl.DateTimeFormat('en-CA').format(new Date()));
}

function dayAfter(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

async function shares(page: Page) {
  return page.getByRole('heading', { name: 'Shares' }).locator('+ ul');
}

test('a member leaves, new expenses skip her, old ones stay, and a preset fills the split', async ({
  newDevice,
  watch,
}) => {
  const { a, b } = await startFlat(newDevice, watch);

  // An expense that includes all three.
  await openTab(a.page, 'Expenses');
  await addExpense(a.page, { title: 'Groceries', amount: '30.00' });

  // Chloe moves out. Today is her last day (the group started today), so Groceries stay valid.
  const today = await todayOn(a.page);
  const tomorrow = dayAfter(today);
  await openTab(a.page, 'More');
  await a.page.getByRole('link', { name: 'Members' }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Members' })).toBeVisible();
  await a.page.getByRole('button', { name: 'Manage Chloe' }).click();
  await pickFormDate(a.page, today, 'Last day');
  await a.page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Check the change' })).toBeVisible();
  await expect(a.page.getByText('Chloe still owes £ 10.00. The balance stays.')).toBeVisible();
  await expect(a.page.getByText('No expenses are affected.')).toBeVisible();
  await a.page.getByRole('button', { name: 'Save change' }).click();
  await expect(a.page.getByText('The active days of Chloe were saved.')).toBeVisible();
  await expect(
    a.page.getByRole('list', { name: 'Members of this group' }).getByText(/^Active\. Last day /),
  ).toBeVisible();

  // A preset with all three members: Ana 50, Ben 30, Chloe 20 shares.
  await openTab(a.page, 'More');
  await a.page.getByRole('link', { name: 'Presets' }).click();
  await expect(
    a.page.getByText('Or save one from a split: Shares, then Save as preset.'),
  ).toBeVisible();
  await a.page.getByRole('button', { name: 'New preset' }).click();
  await a.page.getByLabel('Name', { exact: true }).fill('Flat 50/30/20');
  // Chloe is still active today, so the split starts with all three, one share each.
  await expect(a.page.getByLabel('Chloe: shares')).toHaveValue('1');
  await a.page.getByLabel('Ana: shares').fill('50');
  await a.page.getByLabel('Ben: shares').fill('30');
  await a.page.getByLabel('Chloe: shares').fill('20');
  await a.page.getByRole('button', { name: 'Save preset' }).click();
  await expect(a.page.getByText('The preset Flat 50/30/20 was saved.')).toBeVisible();

  // New expense dated tomorrow: Chloe is not a default participant. The preset drops her, and
  // Ana and Ben keep their shares, 50 to 30 (D50). An expense counts from its
  // date, so both phones' clocks move to tomorrow and the form opens on that day.
  for (const { page } of [a, b]) await page.clock.setFixedTime(new Date(`${tomorrow}T12:00:00`));
  await openTab(a.page, 'Expenses');
  await a.page
    .getByRole('link', { name: /^Add expense$/ })
    .first()
    .click();
  await a.page.getByLabel('Amount', { exact: true }).fill('40.00');
  await a.page.getByLabel('Description').fill('Cleaning');
  await addEveryoneToSplit(a.page);
  const split = a.page.getByRole('list', { name: 'People in the split' });
  await expect(split).toContainText('Ben');
  await expect(split).not.toContainText('Chloe');
  await a.page.getByRole('button', { name: /^Preset:/ }).click();
  await a.page
    .getByRole('group', { name: 'Presets' })
    .getByRole('button', { name: 'Flat 50/30/20' })
    .click();
  const notes = a.page.getByRole('status', { name: 'Preset notes' });
  await expect(notes).toContainText('Chloe is not active on');
  await expect(split).toContainText('£ 25.00');
  await expect(split).toContainText('£ 15.00');
  await a.page.getByRole('button', { name: /^Save (expense|changes)$/ }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Expenses' })).toBeVisible();
  await expect(pill(a.page)).toHaveText('Synced');

  // The old expense is unchanged and Chloe's balance stays.
  await expenseRow(a.page, 'Groceries').click();
  await expect(await shares(a.page)).toContainText('Chloe');
  await expect(await shares(a.page)).toContainText('£ 10.00');
  await openTab(a.page, 'Balances');
  const expected = { Ana: 3500, Ben: -2500, Chloe: -1000 };
  await expectBalances(a.page, expected);

  // The second phone sees the same roster, the same expenses, the preset, and the balances.
  await syncByReload(b.page);
  await openTab(b.page, 'Balances');
  await expectBalances(b.page, expected);
  await openTab(b.page, 'More');
  await b.page.getByRole('link', { name: 'Members' }).click();
  await expect(
    b.page.getByRole('list', { name: 'Members of this group' }).getByText(/^Left\. Last day /),
  ).toBeVisible();
  await openTab(b.page, 'Expenses');
  await expenseRow(b.page, 'Groceries').click();
  await expect(await shares(b.page)).toContainText('Chloe');
  await openTab(b.page, 'Expenses');
  await expenseRow(b.page, 'Cleaning').click();
  await expect(await shares(b.page)).not.toContainText('Chloe');
  await openTab(b.page, 'More');
  await b.page.getByRole('link', { name: 'Presets' }).click();
  await expect(b.page.getByText('Flat 50/30/20', { exact: true })).toBeVisible();
});
