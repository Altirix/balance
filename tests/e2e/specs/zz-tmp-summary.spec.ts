import { expect, test } from '../support/fixtures.ts';
import { startFlat } from '../support/app.ts';

test('tmp summary screenshot', async ({ newDevice, watch, browser, appUrl }) => {
  const { a } = await startFlat(newDevice, watch);
  const items: [string, string, string, string][] = [
    ['Rent', '600.00', 'Bills', '2026-12-01'],
    ['Weekly shop', '84.50', 'Food', '2026-12-02'],
    ['Cinema', '27.00', 'Fun', '2026-12-03'],
    ['Train', '45.00', 'Travel', '2026-12-03'],
    ['Rent', '600.00', 'Bills', '2026-11-01'],
    ['Shop', '120.00', 'Food', '2026-11-12'],
    ['Rent', '600.00', 'Bills', '2026-10-01'],
    ['Pizza', '40.00', 'Fun', '2026-10-20'],
    ['Gift', '30.00', 'Other', '2026-09-20'],
  ];
  for (const [title, amount, cat, date] of items) {
    await a.page.getByRole('link', { name: /^Add (the first )?expense$/ }).first().click();
    await a.page.getByLabel('Amount', { exact: true }).fill(amount);
    await a.page.getByLabel('Description').fill(title);
    await a.page.getByLabel('Date').fill(date);
    await a.page.getByRole('radio', { name: cat }).check({ force: true });
    await a.page.getByRole('button', { name: 'Save expense' }).click();
    await expect(a.page.getByRole('heading', { level: 1, name: 'Expenses' })).toBeVisible();
  }
  const state = await a.page.context().storageState({ indexedDB: true });
  const ctx = await browser.newContext({
    storageState: state,
    baseURL: appUrl,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    locale: 'en-GB',
    timezoneId: 'Europe/London',
  });
  const page = await ctx.newPage();
  await page.goto('/summaries');
  await page.getByRole('button', { name: 'This year' }).click();
  await expect(page.getByRole('heading', { name: 'By member' })).toBeVisible();
  await page.screenshot({ path: '/tmp/claude-0/s/564667834174/scratchpad/m2-11/summary.png', fullPage: true });
  await ctx.close();
});
