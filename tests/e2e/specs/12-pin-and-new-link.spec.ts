import {
  addExpense,
  expenseRow,
  goOffline,
  openTab,
  parseLink,
  pill,
  shownLink,
  startFlat,
  syncByReload,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

const PIN = '482916';

test('A sets a PIN and gets a new link; held B pastes it, enters the PIN, and its change syncs', async ({
  newDevice,
  watch,
  apiUrl,
}) => {
  const { a, b, link } = await startFlat(newDevice, watch);
  await expect(pill(b.page)).toHaveText('Synced');
  // Expected in this test: requests that fail offline, and the 401 and 403 answers to the old
  // link and to a device without the PIN. The browser logs each as a console error.
  watch.allowConsole.push(
    /Failed to load resource: net::ERR_INTERNET_DISCONNECTED/,
    /Failed to load resource: the server responded with a status of 40[13]/,
  );

  // B makes a change that cannot reach the server yet.
  await goOffline(b.page);
  await expect(pill(b.page)).toContainText('Offline');
  await openTab(b.page, 'Expenses');
  await addExpense(b.page, { title: 'Taxi', amount: '30.00', paidBy: 'Ben' });
  await expect(pill(b.page)).toContainText('1 waiting');

  // A sets a PIN in Settings.
  await openTab(a.page, 'More');
  await a.page.getByRole('link', { name: 'Settings and privacy' }).click();
  await a.page.getByRole('button', { name: /^Group PIN/ }).click();
  await a.page.getByLabel('New PIN', { exact: true }).fill(PIN);
  await a.page.getByLabel('Type it again').fill(PIN);
  await a.page.getByRole('button', { name: 'Set PIN' }).click();
  await expect(a.page.getByText(/^PIN set\./)).toBeVisible();
  await expect(a.page.getByLabel('Current PIN')).toBeVisible();
  await a.page
    .getByRole('dialog', { name: 'Group PIN' })
    .getByRole('button', { name: 'Close' })
    .click();

  // A gets a new link. The old link stops working at once.
  await a.page.getByRole('button', { name: /^Group link/ }).click();
  await a.page.getByRole('button', { name: 'Yes, get a new link' }).click();
  await expect(a.page.getByText(/^New link ready\./)).toBeVisible();
  const fresh = parseLink(await shownLink(a.page, 'Copy new group link'));
  watch.secrets.add(fresh.token);
  expect(fresh.groupId).toBe(link.groupId);
  expect(fresh.token).not.toBe(link.token);
  const old = await fetch(`${apiUrl}/v1/groups/${link.groupId}`, {
    headers: { Authorization: `Bearer ${link.token}` },
  });
  expect(old.status).toBe(401);
  // The new token alone is not enough: the group has a PIN.
  const noGrant = await fetch(`${apiUrl}/v1/groups/${link.groupId}`, {
    headers: { Authorization: `Bearer ${fresh.token}` },
  });
  expect(noGrant.status).toBe(403);

  // B comes back online with the old link: held, with its change kept.
  await b.context.setOffline(false);
  await expect(
    b.page.getByText('This link no longer works. Ask a member for the new link.'),
  ).toBeVisible();
  await expect(expenseRow(b.page, 'Taxi')).toBeVisible();

  // B pastes the new link and enters the PIN.
  await b.page.getByLabel('Paste the new link').fill(fresh.url);
  await b.page.getByRole('button', { name: 'Use this link' }).click();
  await expect(b.page.getByRole('heading', { name: 'Enter the group PIN' })).toBeVisible();
  await b.page.getByLabel('Group PIN', { exact: true }).fill('000000');
  await b.page.getByRole('button', { name: 'Open group' }).click();
  await expect(b.page.getByText('That PIN is not right. Try again.')).toBeVisible();
  await b.page.getByLabel('Group PIN', { exact: true }).fill(PIN);
  await b.page.getByRole('button', { name: 'Open group' }).click();
  await expect(b.page.getByRole('heading', { level: 1, name: /^Hi, / })).toBeVisible();
  await expect(pill(b.page)).toHaveText('Synced');

  // A still works with its own new link and grant, and sees B's change.
  await syncByReload(a.page);
  await openTab(a.page, 'Expenses');
  await expect(expenseRow(a.page, 'Taxi')).toBeVisible();
});
