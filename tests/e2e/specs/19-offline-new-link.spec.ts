import {
  addExpense,
  expenseRow,
  goOffline,
  openTab,
  parseLink,
  pill,
  serverLog,
  shownLink,
  startFlat,
  syncByReload,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

test('a phone offline through a link rotation keeps its pending expenses and sends them after the new link', async ({
  newDevice,
  watch,
  apiUrl,
}) => {
  const { a, b, link } = await startFlat(newDevice, watch);
  await expect(pill(b.page)).toHaveText('Synced');
  // Expected here: requests that fail offline, and the 401 answers to the old link.
  watch.allowConsole.push(
    /Failed to load resource: net::ERR_INTERNET_DISCONNECTED/,
    /Failed to load resource: the server responded with a status of 401/,
  );

  // B is offline and adds an expense.
  await goOffline(b.page);
  await openTab(b.page, 'Expenses');
  await addExpense(b.page, { title: 'Taxi', amount: '30.00', paidBy: 'Ben' });
  await expect(pill(b.page)).toContainText('1 waiting');

  // Meanwhile A gets a new link. The old link stops at once.
  await openTab(a.page, 'More');
  await a.page.getByRole('link', { name: 'Settings and privacy' }).click();
  await a.page.getByRole('button', { name: 'Get a new link' }).click();
  await a.page.getByRole('button', { name: 'Yes, get a new link' }).click();
  await expect(a.page.getByText(/^New link ready\./)).toBeVisible();
  const fresh = parseLink(await shownLink(a.page, 'Copy new group link'));
  watch.secrets.add(fresh.token);
  expect(fresh.token).not.toBe(link.token);

  // B comes back: the old link is refused. B is held, and its change stays on the phone.
  await b.context.setOffline(false);
  await expect(
    b.page.getByText('This link no longer works. Ask a member for the new link.'),
  ).toBeVisible();
  await openTab(b.page, 'Expenses');
  await expect(expenseRow(b.page, 'Taxi')).toBeVisible();
  // A second change while held also waits.
  await addExpense(b.page, { title: 'Snacks', amount: '4.50', paidBy: 'Ben' });
  await expect(b.page.getByLabel('Paste the new link')).toBeVisible();
  const before = await serverLog(apiUrl, fresh);
  expect(before.filter((e) => e.type === 'expense.created')).toHaveLength(0);

  // B pastes the new link. No PIN: sync starts again and sends both expenses once.
  await b.page.getByLabel('Paste the new link').fill(fresh.url);
  await b.page.getByRole('button', { name: 'Use this link' }).click();
  await expect(pill(b.page)).toHaveText('Synced');
  await expect
    .poll(async () =>
      (await serverLog(apiUrl, fresh))
        .filter((e) => e.type === 'expense.created')
        .map((e) => e.payload.title)
        .sort(),
    )
    .toEqual(['Snacks', 'Taxi']);

  await syncByReload(a.page);
  await openTab(a.page, 'Expenses');
  await expect(expenseRow(a.page, 'Taxi')).toContainText('£ 30.00');
  await expect(expenseRow(a.page, 'Snacks')).toContainText('£ 4.50');
  // The old token still gets nothing.
  const old = await fetch(`${apiUrl}/v1/groups/${link.groupId}/events?after=0`, {
    headers: { Authorization: `Bearer ${link.token}` },
  });
  expect(old.status).toBe(401);
});
