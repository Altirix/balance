import {
  expectBalances,
  londonToday,
  openTab,
  pickFormDate,
  readBalances,
  serverLog,
  startFlat,
  syncByReload,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/** The clock instant at noon UTC of a date, as the worker tick gets it. The group zone is London. */
function noon(date: string): string {
  return `${date}T12:00:00.000Z`;
}

const sum = (balances: Record<string, number>) =>
  Object.values(balances).reduce((n, v) => n + v, 0);

test('a EUR recurring bill in a GBP group posts at the rate of its run date, and a second phone agrees', async ({
  newDevice,
  watch,
  apiUrl,
  runWorkerTick,
  seedRates,
}) => {
  const { a, b, link } = await startFlat(newDevice, watch);
  const today = londonToday();

  // Phone A sets up a monthly EUR bill. The form has a currency picker and no rate section.
  await openTab(a.page, 'More');
  await a.page.getByRole('link', { name: 'Recurring bills' }).click();
  await a.page.getByRole('button', { name: 'New recurring bill' }).click();
  await a.page.getByRole('button', { name: /^Currency: / }).click();
  await a.page.getByRole('combobox', { name: 'Search currencies' }).fill('EUR');
  await a.page.getByRole('option', { name: /EUR,/ }).click();
  await expect(
    a.page.getByText(
      'Each run uses the rate of its run date and is added when that rate is ready.',
    ),
  ).toBeVisible();
  await expect(a.page.getByRole('button', { name: 'Enter my own rate' })).toHaveCount(0);
  await a.page.getByLabel('Amount', { exact: true }).fill('40.00');
  await a.page.getByLabel('Description').fill('Gym');
  // A new bill splits among nobody until people are added.
  await a.page.getByRole('button', { name: 'Add everyone to the split' }).click();
  await pickFormDate(a.page, today, 'First date');
  await a.page.getByRole('button', { name: 'Save recurring bill' }).click();
  await expect(a.page.getByText('The recurring bill Gym was saved.')).toBeVisible();
  await expect(a.page.getByText('€ 40.00')).toBeVisible();
  await expect
    .poll(async () => (await serverLog(apiUrl, link)).some((e) => e.type === 'recurring.created'))
    .toBe(true);

  // The provider has the rate of the run date. The tick posts the run once.
  await seedRates({ [today]: { GBP: '0.8600' } });
  expect(await runWorkerTick(noon(today), link.groupId)).toMatchObject({ posted: 1, failures: [] });
  expect(await runWorkerTick(noon(today), link.groupId)).toMatchObject({ posted: 0 });

  // Phone B sees the expense in EUR with its base amount, marked as recurring, with a final rate.
  await syncByReload(b.page);
  await openTab(b.page, 'Expenses');
  const row = b.page.getByRole('link', { name: /^Gym, €\s40\.00 \(£\s34\.40\), .*, Recurring$/ });
  await expect(row).toBeVisible();
  await expect(row.getByText('Provisional')).toHaveCount(0);
  await row.click();
  await expect(b.page.getByText('1 GBP = 1.1628 EUR')).toBeVisible();

  // Balances: Ana paid £ 34.40 for three. The shares add up to the base amount on both phones.
  await syncByReload(a.page);
  await openTab(a.page, 'Balances');
  await openTab(b.page, 'Balances');
  const onA = await readBalances(a.page);
  expect(sum(onA)).toBe(0);
  expect(onA.Ana).toBeGreaterThanOrEqual(2293);
  expect(onA.Ana).toBeLessThanOrEqual(2294);
  await expectBalances(b.page, onA);

  const posted = (await serverLog(apiUrl, link)).filter((e) => e.type === 'expense.created');
  expect(posted.map((e) => e.device_id)).toEqual(['system']);
});
