import type { Page } from '@playwright/test';
import {
  addExpense,
  expenseRow,
  openTab,
  parseLink,
  pill,
  serverLog,
  startFlat,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/** A live notice reaches the other phone in about this long. A timer pull would take 60 s. */
const LIVE_MS = 3_000;

/** Today in Europe/London as `YYYY-MM-DD` (the zone of the test phones and of the group). */
function londonToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
}

/** Resolves when the page has an open stream answer (status 200) for its group. */
function streamOpened(page: Page): Promise<unknown> {
  return page.waitForResponse(
    (r) => /\/v1\/groups\/[^/]+\/stream$/.test(r.url()) && r.status() === 200,
  );
}

test('live update: an expense, a worker post, and a new link reach the other phone without a reload', async ({
  newDevice,
  watch,
  apiUrl,
  runWorkerTick,
}) => {
  const { a, b, link } = await startFlat(newDevice, watch);
  await expect(pill(a.page)).toHaveText('Synced');
  await expect(pill(b.page)).toHaveText('Synced');
  // Both phones show the list, then open their streams again so the test knows they are open.
  const bOpen = streamOpened(b.page);
  const aOpen = streamOpened(a.page);
  await openTab(a.page, 'Expenses');
  await openTab(b.page, 'Expenses');
  await b.page.reload();
  await a.page.reload();
  await Promise.all([aOpen, bOpen]);

  // 1. A adds an expense. B shows it within about two seconds, with no reload.
  await addExpense(a.page, { title: 'Groceries', amount: '48.00', paidBy: 'Ana' });
  await expect
    .poll(async () => (await serverLog(apiUrl, link)).some((e) => e.type === 'expense.created'))
    .toBe(true);
  await expect(expenseRow(b.page, 'Groceries')).toBeVisible({ timeout: LIVE_MS });

  // 2. A sets up a monthly bill from today. A worker tick posts today's run. Both phones show it
  // without a reload: the worker is another writer, and its notice comes through LISTEN.
  const today = londonToday();
  await openTab(a.page, 'More');
  await a.page.getByRole('link', { name: 'Recurring bills' }).click();
  await a.page.getByRole('link', { name: 'New recurring bill' }).click();
  await a.page.getByLabel('Amount', { exact: true }).fill('90.00');
  await a.page.getByLabel('Description').fill('Rent');
  await a.page.getByLabel('First date').fill(today);
  await a.page.getByRole('button', { name: 'Save recurring bill' }).click();
  await expect(a.page.getByText('The recurring bill Rent was saved.')).toBeVisible();
  await expect
    .poll(async () => (await serverLog(apiUrl, link)).some((e) => e.type === 'recurring.created'))
    .toBe(true);
  await openTab(a.page, 'Expenses');
  expect(await runWorkerTick(`${today}T23:00:00.000Z`)).toMatchObject({ posted: 1, failures: [] });
  await expect(expenseRow(a.page, 'Rent')).toBeVisible({ timeout: LIVE_MS });
  await expect(expenseRow(b.page, 'Rent')).toBeVisible({ timeout: LIVE_MS });

  // 3. A gets a new link. The server closes B's stream; B pulls, gets 401, and shows Held.
  // Expected in this test: the 401 answers to B's old link, logged by the browser.
  watch.allowConsole.push(/Failed to load resource: the server responded with a status of 401/);
  await openTab(a.page, 'More');
  await a.page.getByRole('link', { name: 'Settings and privacy' }).click();
  await a.page.getByRole('button', { name: 'Get a new link' }).click();
  await a.page.getByRole('button', { name: 'Yes, get a new link' }).click();
  await expect(a.page.getByText(/^New link ready\./)).toBeVisible();
  const fresh = parseLink(await a.page.getByLabel('New group link').inputValue());
  watch.secrets.add(fresh.token);
  await expect(
    b.page.getByText('This link no longer works. Ask a member for the new link.'),
  ).toBeVisible({ timeout: LIVE_MS });
  // B keeps its data.
  await expect(expenseRow(b.page, 'Groceries')).toBeVisible();
});
