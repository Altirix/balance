import {
  addExpense,
  openMember,
  openTab,
  pill,
  startFlat,
  syncByReload,
  withPushService,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

test('Ben turns on reminders, and Ana reminds him to pay once a day', async ({
  newDevice,
  watch,
}) => {
  const { a, b } = await startFlat(newDevice, watch);
  await withPushService(b.page);
  await openTab(a.page, 'Expenses');
  await addExpense(a.page, { title: 'Groceries', amount: '48.00', paidBy: 'Ana' });
  await expect(pill(a.page)).toHaveText('Synced');
  await syncByReload(b.page);

  // Ben has no notifications yet: Ana can only send a message.
  await openTab(a.page, 'Balances');
  await openMember(a.page, 'Ben');
  await a.page.getByRole('button', { name: 'Remind Ben' }).click();
  const remind = a.page.getByRole('dialog', { name: 'Remind Ben' });
  await expect(remind.getByRole('button', { name: 'Share a message' })).toBeVisible();
  await expect(remind.getByRole('button', { name: 'Send notification' })).toBeHidden();
  await remind.getByRole('button', { name: 'Close' }).click();

  await openTab(b.page, 'More');
  await b.page.getByRole('button', { name: /^Notifications/ }).click();
  const choices = b.page.getByRole('dialog', { name: 'Notifications' });
  await choices.getByText('Reminders to pay').click();
  await expect(choices.getByRole('switch', { name: 'Reminders to pay' })).toBeChecked();
  await choices.getByRole('button', { name: 'Close' }).click();
  await expect(b.page.getByRole('button', { name: /^Notifications.*On$/ })).toBeVisible();

  await a.page.getByRole('button', { name: 'Remind Ben' }).click();
  await remind.getByRole('button', { name: 'Send notification' }).click();
  await expect(remind.getByRole('status')).toHaveText('Ben gets a notification.');
  await remind.getByRole('button', { name: 'Close' }).click();

  await a.page.getByRole('button', { name: 'Remind Ben' }).click();
  await remind.getByRole('button', { name: 'Send notification' }).click();
  await expect(remind.getByRole('status')).toHaveText(
    'Ben already got a reminder in the last day.',
  );
});

test('Ana turns on weekly reminders for the group, and Ben sees who did', async ({
  newDevice,
  watch,
}) => {
  const { a, b } = await startFlat(newDevice, watch);
  await openTab(a.page, 'More');
  await a.page.getByRole('button', { name: /^Notifications/ }).click();
  const sheet = a.page.getByRole('dialog', { name: 'Notifications' });
  await sheet.getByText('Weekly reminders').click();
  await expect(sheet.getByRole('switch', { name: 'Weekly reminders' })).toBeChecked();
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(pill(a.page)).toHaveText('Synced');

  await syncByReload(b.page);
  await openTab(b.page, 'Activity');
  await expect(b.page.getByText('Ana turned on weekly reminders to pay')).toBeVisible();
});
