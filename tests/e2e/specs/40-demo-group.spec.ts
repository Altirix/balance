import { addExpense, expenseRow, openTab, pill, syncByReload } from '../support/app.ts';
import { expect, test, type Device } from '../support/fixtures.ts';

const TRY = 'Try the demo';
const RESET = 'The demo was reset';

/** Opens the demo from the start page and becomes Zephyr, the first sample member. */
async function openDemo({ page }: Device): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: TRY }).click();
  await expect(page.getByRole('heading', { name: 'Who are you?' })).toBeVisible();
  await page.getByRole('button', { name: /^Zephyr, member since/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Hi, / })).toBeVisible();
}

test('the demo group: off by default; on, a phone opens it, adds an expense, and after a reset gets a fresh copy', async ({
  newDevice,
  watch,
  apiUrl,
  setDemo,
  resetDemo,
}) => {
  // The phone's next sync after the reset hears 410: expected here.
  watch.allowConsole.push(/Failed to load resource: the server responded with a status of 410/);
  const phone = await newDevice('A');

  // Off (the default): no entry on the start page, and no demo route.
  await phone.page.goto('/');
  await expect(phone.page.getByRole('link', { name: 'Create group' })).toBeVisible();
  await expect(phone.page.getByRole('button', { name: TRY })).toHaveCount(0);
  expect((await fetch(`${apiUrl}/v1/demo`)).status).toBe(404);

  // On: the start page offers it, and the join flow opens the seeded group.
  await setDemo(true);
  await openDemo(phone);
  const notice = phone.page.getByRole('note', { name: 'Public demo group' });
  await expect(notice).toContainText('Anyone can see and change it. It resets every 6 hours.');
  await expect(notice).toContainText('Next reset:');
  // The notice keeps clear of the header pill above it.
  const headerBottom = await phone.page
    .locator('.app-header__inner')
    .evaluate((el) => el.getBoundingClientRect().bottom);
  const noticeTop = await notice.evaluate((el) => el.getBoundingClientRect().top);
  expect(noticeTop - headerBottom).toBeGreaterThanOrEqual(8);
  await openTab(phone.page, 'Expenses');
  await expect(expenseRow(phone.page, 'Apartment, three nights')).toBeVisible();
  await expect(expenseRow(phone.page, 'Dinner at the harbour')).toBeVisible();
  await expect(expenseRow(phone.page, 'Airport parking at home')).toBeVisible();

  // Anyone can change it: the phone adds an expense, and it syncs.
  await addExpense(phone.page, { title: 'Ice cream', amount: '7.50' });
  await expect(pill(phone.page)).toHaveText('Synced');

  // Refused actions are not offered, with the reason.
  await openTab(phone.page, 'More');
  await expect(
    phone.page.getByText('The demo group has no PIN, and its link cannot be changed.').first(),
  ).toBeVisible();
  await expect(phone.page.getByRole('button', { name: /^Delete group/ })).toHaveCount(0);

  // The server resets the demo: a new group with a new link, the old one deleted.
  const first = (await (await fetch(`${apiUrl}/v1/demo`)).json()) as { group_id: string };
  const reset = await resetDemo();
  expect(reset.replaced).toBe(first.group_id);
  expect(reset.groupId).not.toBe(first.group_id);

  // The phone's next sync hears that the old group is gone.
  await phone.page.reload();
  await expect(phone.page.getByRole('heading', { name: RESET })).toBeVisible();
  await phone.page.getByRole('button', { name: 'OK' }).click();

  // The start page opens the fresh copy: seeded data, without the phone's expense.
  await openDemo(phone);
  await openTab(phone.page, 'Expenses');
  await expect(expenseRow(phone.page, 'Apartment, three nights')).toBeVisible();
  await expect(expenseRow(phone.page, 'Ice cream')).toHaveCount(0);
  await syncByReload(phone.page);
});
