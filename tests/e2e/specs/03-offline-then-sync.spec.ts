import {
  addExpense,
  becomeOfflineReady,
  expectBalances,
  expenseRow,
  openTab,
  pill,
  readBalances,
  startFlat,
  syncByReload,
  goOffline,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

test('an expense added offline survives a reload and syncs when the signal returns', async ({
  newDevice,
  watch,
}) => {
  const { a, b } = await startFlat(newDevice, watch);
  await expect(pill(b.page)).toHaveText('Synced');
  // The worker controls the page after one reload. Without it an offline reload cannot work.
  await becomeOfflineReady(b.page);

  // A request that is in flight when the signal drops fails in the browser. That is expected.
  watch.allowConsole.push(/Failed to load resource: net::ERR_INTERNET_DISCONNECTED/);
  await goOffline(b.page);
  await expect(pill(b.page)).toContainText('Offline');

  await openTab(b.page, 'Expenses');
  await addExpense(b.page, {
    title: 'Taxi',
    amount: '30.00',
    paidBy: 'Ben',
    percent: { Ben: '50', Ana: '25', Chloe: '25' },
  });
  await expect(pill(b.page)).toContainText('Offline');
  await expect(pill(b.page)).toContainText('1 waiting');

  // Reload with no network: the service worker serves the app, IndexedDB keeps the data.
  await b.page.reload();
  await expect(b.page.getByRole('heading', { level: 1, name: 'Expenses' })).toBeVisible();
  await expect(expenseRow(b.page, 'Taxi')).toBeVisible();
  await expect(pill(b.page)).toContainText('1 waiting');
  await openTab(b.page, 'Balances');
  await expectBalances(b.page, { Ana: -750, Ben: 1500, Chloe: -750 });

  // The signal returns: the app's own online trigger pushes the change.
  await b.context.setOffline(false);
  await expect(pill(b.page)).toHaveText('Synced');

  await syncByReload(a.page);
  await openTab(a.page, 'Expenses');
  await expect(expenseRow(a.page, 'Taxi')).toBeVisible();
  await openTab(a.page, 'Balances');

  const onA = await expectBalancesEqual(a.page, b.page);
  expect(Object.values(onA).reduce((sum, n) => sum + n, 0)).toBe(0);
  expect(onA).toEqual({ Ana: -750, Ben: 1500, Chloe: -750 });

  await openTab(a.page, 'Activity');
  await expect(
    a.page.getByRole('list', { name: 'Activity, newest first' }).getByText('Ben added Taxi'),
  ).toBeVisible();
});

async function expectBalancesEqual(
  first: Parameters<typeof readBalances>[0],
  second: Parameters<typeof readBalances>[0],
): Promise<Record<string, number>> {
  await openTab(second, 'Balances');
  await expect.poll(() => readBalances(first)).toEqual(await readBalances(second));
  return readBalances(first);
}
