import { addExpense, openMember, openTab, pill, startFlat, syncByReload } from '../support/app.ts';
import { expect, test, type Device } from '../support/fixtures.ts';

/**
 * The headless browser has no push service: it hands out a subscription as a real one looks. The
 * message itself is tested in apps/worker/test/push.test.ts.
 */
async function withPushService({ context, page }: Device): Promise<void> {
  await context.grantPermissions(['notifications']);
  await page.addInitScript(() => {
    const subscription = {
      endpoint: `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`,
      options: {},
      toJSON() {
        const keys = { p256dh: `B${'A'.repeat(86)}`, auth: 'A'.repeat(22) };
        return { endpoint: this.endpoint, keys };
      },
      unsubscribe: async () => true,
    };
    Object.assign(PushManager.prototype, {
      getSubscription: async () => null,
      subscribe: async () => subscription,
    });
  });
  await page.reload();
}

test('Ben turns on reminders, and Ana reminds him to pay once a day', async ({
  newDevice,
  watch,
}) => {
  const { a, b } = await startFlat(newDevice, watch);
  await withPushService(b);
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
