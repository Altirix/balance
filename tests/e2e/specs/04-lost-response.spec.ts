import {
  addExpense,
  expenseRow,
  openTab,
  pill,
  serverLog,
  startFlat,
  syncByReload,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

test('a push whose response is lost is retried and stored once', async ({
  newDevice,
  watch,
  apiUrl,
}) => {
  // The aborted request shows up as a failed resource in the console. That is the point here.
  watch.allowConsole.push(/Failed to load resource: net::ERR_(FAILED|CONNECTION_RESET)/);
  const { a, b, link } = await startFlat(newDevice, watch);
  await expect(pill(a.page)).toHaveText('Synced');

  let pushes = 0;
  let dropped = 0;
  await a.page.route('**/v1/groups/*/events', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    pushes += 1;
    if (dropped === 0) {
      dropped += 1;
      // The server gets the request and stores the event. The phone never sees the answer.
      await route.fetch();
      return route.abort('connectionreset');
    }
    return route.continue();
  });

  await openTab(a.page, 'Expenses');
  await addExpense(a.page, { title: 'Dinner', amount: '24.00', paidBy: 'Ana' });

  await expect.poll(() => pushes, { message: 'push attempts' }).toBeGreaterThanOrEqual(2);
  expect(dropped).toBe(1);
  await expect(pill(a.page)).toHaveText('Synced');

  // Exactly one copy on A, on B, and in the server log.
  await expect(expenseRow(a.page, 'Dinner')).toHaveCount(1);
  await syncByReload(b.page);
  await openTab(b.page, 'Expenses');
  await expect(expenseRow(b.page, 'Dinner')).toHaveCount(1);

  const created = (await serverLog(apiUrl, link)).filter((e) => e.type === 'expense.created');
  expect(created).toHaveLength(1);
  expect(created[0]?.payload.title).toBe('Dinner');
});
