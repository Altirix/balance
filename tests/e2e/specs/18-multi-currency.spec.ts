import type { Page } from '@playwright/test';
import {
  expectBalances,
  expenseRow,
  openTab,
  readBalances,
  serverLog,
  startFlat,
  syncByReload,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/** Today in Europe/London as `YYYY-MM-DD` (the zone of the test phones and of the group). */
function londonToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
}

function addDays(date: string, k: number): string {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + k)).toISOString().slice(0, 10);
}

/** Opens Add expense, picks a currency, fills the form, and saves. */
async function addForeignExpense(
  page: Page,
  input: { title: string; amount: string; currency: string },
): Promise<void> {
  await page
    .getByRole('link', { name: /^Add (the first )?expense$/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Add expense' })).toBeVisible();
  await page.getByRole('button', { name: /^Currency: / }).click();
  await page.getByRole('combobox', { name: 'Search currencies' }).fill(input.currency);
  await page.getByRole('option', { name: new RegExp(`${input.currency},`) }).click();
  await page.getByLabel('Amount', { exact: true }).fill(input.amount);
  await page.getByLabel('Description').fill(input.title);
}

async function saveExpense(page: Page, title: string): Promise<void> {
  await page.getByRole('button', { name: 'Save expense' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Expenses' })).toBeVisible();
  await expect(expenseRow(page, title)).toBeVisible();
}

/**
 * Pretend that 15 minutes have passed: the rate cache waits that long to refresh while a
 * provisional rate waits, and the rates route says `max-age=900`. This clears both: the saved
 * time of the last refresh, and the HTTP cache of the browser.
 */
async function letRatesExpire(page: Page): Promise<void> {
  const client = await page.context().newCDPSession(page);
  await client.send('Network.clearBrowserCache');
  await client.detach();
  await page.evaluate(
    () =>
      new Promise<void>((ok, fail) => {
        const open = indexedDB.open('balance');
        open.onerror = () => fail(new Error('cannot open the device database'));
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('meta', 'readwrite');
          tx.objectStore('meta').delete('fx_rates_refreshed_at');
          tx.oncomplete = () => {
            db.close();
            ok();
          };
          tx.onerror = () => fail(new Error('cannot write the device database'));
        };
      }),
  );
}

const sum = (balances: Record<string, number>) =>
  Object.values(balances).reduce((n, v) => n + v, 0);

test('a EUR expense in a GBP group gives equal balances on both phones, and a provisional rate becomes final', async ({
  newDevice,
  watch,
  apiUrl,
  seedRates,
}) => {
  const today = londonToday();
  const yesterday = addDays(today, -1);
  // The provider has published yesterday only. Today's rate comes later in the test.
  await seedRates({ [yesterday]: { GBP: '0.8571', USD: '1.0850' } });
  const { a, b, link } = await startFlat(newDevice, watch);
  // Both devices pull and fetch the rates when they start.
  await syncByReload(a.page);
  await syncByReload(b.page);

  // 1. No rate for today yet: the last cached rate is provisional.
  await openTab(a.page, 'Expenses');
  await addForeignExpense(a.page, { title: 'Taxi', amount: '30.00', currency: 'EUR' });
  await expect(a.page.getByText('Provisional rate. It will be replaced after sync.')).toBeVisible();
  await expect(
    a.page.getByText('1 EUR = 0.8571 GBP, last rate saved on this device'),
  ).toBeVisible();
  await expect(a.page.getByText('In the group currency: £25.71')).toBeVisible();
  await saveExpense(a.page, 'Taxi');
  await expect(a.page.getByRole('link', { name: /^Taxi, €30\.00 \(£25\.71\), / })).toBeVisible();
  await expect(
    a.page.getByRole('link', { name: /^Taxi, / }).getByText('Provisional'),
  ).toBeVisible();

  await syncByReload(b.page);
  await openTab(b.page, 'Expenses');
  await expect(
    b.page.getByRole('link', { name: /^Taxi, / }).getByText('Provisional'),
  ).toBeVisible();
  await openTab(a.page, 'Balances');
  await openTab(b.page, 'Balances');
  const provisional = await readBalances(a.page);
  expect(sum(provisional)).toBe(0);
  expect(provisional.Ana).toBeGreaterThan(0);
  await expectBalances(b.page, provisional);

  // 2. The provider publishes today. After a sync the rate is final, and a notice says so.
  await seedRates({ [today]: { GBP: '0.8600', USD: '1.0900' } });
  await letRatesExpire(a.page);
  await syncByReload(a.page);
  await expect
    .poll(
      async () =>
        (await serverLog(apiUrl, link)).filter((e) => e.type === 'expense.rate_confirmed').length,
      { message: 'a rate confirmation on the server' },
    )
    .toBeGreaterThan(0);

  await syncByReload(b.page);
  await openTab(b.page, 'Expenses');
  await expect(b.page.getByRole('link', { name: /^Taxi, €30\.00 \(£25\.80\), / })).toBeVisible();
  await expect(b.page.getByRole('link', { name: /^Taxi, / }).getByText('Provisional')).toHaveCount(
    0,
  );
  await expect(
    b.page.getByText('A final exchange rate replaced a provisional rate. Balances changed.'),
  ).toBeVisible();
  await b.page.getByRole('link', { name: /^Taxi, / }).click();
  await expect(b.page.getByText('From the provider')).toBeVisible();
  await expect(b.page.getByText('1 EUR = 0.86 GBP')).toBeVisible();

  await syncByReload(a.page);
  await openTab(a.page, 'Balances');
  await openTab(b.page, 'Balances');
  await expect.poll(async () => sum(await readBalances(a.page)), { message: 'sum on A' }).toBe(0);
  const final = await readBalances(a.page);
  // The final rate is higher than the provisional one, so the balances moved.
  expect(final.Ana).toBeGreaterThan(provisional.Ana ?? 0);
  await expectBalances(b.page, final);

  // 3. A new expense now gets the final rate of today.
  await openTab(a.page, 'Expenses');
  await addForeignExpense(a.page, { title: 'Hotel', amount: '40.00', currency: 'EUR' });
  await expect(
    a.page.getByText(/^1 EUR = 0\.86 GBP, rate of .*, from the provider$/),
  ).toBeVisible();
  await expect(a.page.getByText('In the group currency: £34.40')).toBeVisible();
  await saveExpense(a.page, 'Hotel');
  await expect(a.page.getByRole('link', { name: /^Hotel, €40\.00 \(£34\.40\), / })).toBeVisible();
  await syncByReload(b.page);
  await openTab(b.page, 'Expenses');
  await expect(b.page.getByRole('link', { name: /^Hotel, €40\.00 \(£34\.40\), / })).toBeVisible();
  await openTab(a.page, 'Balances');
  await openTab(b.page, 'Balances');
  await expect.poll(async () => sum(await readBalances(a.page)), { message: 'sum on A' }).toBe(0);
  const both = await readBalances(a.page);
  expect(both.Ana).toBeGreaterThan(final.Ana ?? 0);
  await expectBalances(b.page, both);
  expect(sum(await readBalances(b.page))).toBe(0);
});
