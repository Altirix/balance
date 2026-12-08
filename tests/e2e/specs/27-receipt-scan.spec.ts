import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import {
  escapeRegExp,
  expectBalances,
  openTab,
  pill,
  startFlat,
  syncByReload,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/** One real receipt image of the fixtures. The fake model ignores the pixels. */
const IMAGE = fileURLToPath(
  new URL('../../fixtures/receipts/images/cafe-eur.webp', import.meta.url),
);

/**
 * What the fake model answers: three lines that add up to 44.50, and a printed total of 46.00.
 * The 1.50 gap is the total mismatch that the member fixes on the review screen.
 */
const MODEL_ANSWER = JSON.stringify({
  currency: 'GBP',
  items: [
    { name: 'Margherita', quantity: 1, unit_price: '12.00', line_price: '12.00' },
    { name: 'Carbonara', quantity: 1, unit_price: '14.50', line_price: '14.50' },
    { name: 'Red wine', quantity: 1, unit_price: '18.00', line_price: '18.00' },
  ],
  tax: null,
  tip: null,
  discount: null,
  total: '46.00',
  tax_included: null,
});

// The fake scan of the harness is one switch for all phones, so these tests run one after the other.
test.describe.configure({ mode: 'serial' });

/** Opens Add expense from the Expenses tab. */
async function openAddExpense(page: Page): Promise<void> {
  await openTab(page, 'Expenses');
  await page
    .getByRole('link', { name: /^Add (the first )?expense$/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Add expense' })).toBeVisible();
}

test('with the server scan off the scan button still shows, with no error and no choice', async ({
  newDevice,
  watch,
}) => {
  const { a } = await startFlat(newDevice, watch);
  // The default reader runs on the device (D33), so the button does not depend on the server.
  const answered = a.page.waitForResponse((r) => r.url().endsWith('/v1/scan/status'));
  await openAddExpense(a.page);
  await expect(a.page.getByLabel('Amount', { exact: true })).toBeVisible();
  await expect(a.page.getByRole('link', { name: 'Scan receipt' })).toBeVisible();
  await a.page.getByRole('link', { name: 'Scan receipt' }).click();
  expect(await (await answered).json()).toEqual({ enabled: false });
  await expect(a.page.getByRole('heading', { level: 1, name: 'Scan receipt' })).toBeVisible();
  await expect(a.page.getByRole('radio')).toHaveCount(0);
  await expect(a.page.getByRole('alert')).toHaveCount(0);
});

test('Back from Scan receipt and then from Add expense lands on the expenses list, with no loop', async ({
  newDevice,
  watch,
}) => {
  const { a } = await startFlat(newDevice, watch);
  await openAddExpense(a.page);
  await a.page.getByLabel('Description').fill('Taxi');
  await a.page.getByRole('link', { name: 'Scan receipt' }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Scan receipt' })).toBeVisible();
  await a.page.getByRole('link', { name: 'Back to add expense' }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Add expense' })).toBeVisible();
  // Back popped to the same form: what was typed is still there.
  await expect(a.page.getByLabel('Description')).toHaveValue('Taxi');
  await a.page.getByRole('link', { name: 'Back', exact: true }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Expenses' })).toBeVisible();
  // The browser Back from the list leaves the expenses (no Add, Scan, Add, Scan in between).
  await a.page.goBack();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Add expense' })).toBeHidden();
});

test('a scan, a fixed total, and two phones that assign items at the same time', async ({
  newDevice,
  watch,
  setScan,
}) => {
  await setScan({ on: true, answer: MODEL_ANSWER });
  const { a, b } = await startFlat(newDevice, watch);

  // Phone A scans the receipt.
  await openAddExpense(a.page);
  await a.page.getByRole('link', { name: 'Scan receipt' }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Scan receipt' })).toBeVisible();
  // The camera input asks for the back camera. The gallery input takes the fixture.
  await expect(a.page.getByTestId('scan-camera-input')).toHaveAttribute('capture', 'environment');
  // External LLM only: turn it on, then turn on-device OCR off.
  await a.page.getByRole('button', { name: 'External LLM' }).click();
  await a.page.getByRole('button', { name: 'On-device OCR' }).click();
  await a.page.getByTestId('scan-file-input').setInputFiles(IMAGE);

  // Review: the scanned values are editable fields and the total check shows the gap.
  await expect(a.page.getByRole('heading', { level: 1, name: 'Check the receipt' })).toBeVisible();
  await expect(a.page.getByLabel('Item name', { exact: true })).toHaveCount(3);
  await expect(a.page.getByLabel('Item name', { exact: true }).first()).toHaveValue('Margherita');
  await expect(a.page.getByLabel('Price', { exact: true }).nth(1)).toHaveValue('14.50');
  const check = a.page.locator('#scan-total-check');
  await expect(check).toContainText('The receipt total is £1.50 more than the lines.');

  // Saving is blocked until the mismatch is fixed.
  await a.page.getByLabel('Description').fill('Pizza night');
  await a.page.getByRole('button', { name: 'Save and choose who had what' }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Check the receipt' })).toBeVisible();

  await a.page.getByRole('button', { name: 'Add an adjustment line' }).click();
  await expect(a.page.getByLabel('Item name', { exact: true })).toHaveCount(4);
  await expect(a.page.getByLabel('Item name', { exact: true }).last()).toHaveValue('Adjustment');
  await expect(a.page.getByLabel('Price', { exact: true }).last()).toHaveValue('1.50');
  await expect(check).toContainText('The total £46.00 matches the lines.');

  await a.page.getByRole('button', { name: 'Save and choose who had what' }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Assign items' })).toBeVisible();
  expect(new URL(a.page.url()).pathname).toMatch(/^\/group\/expenses\/[^/]+\/assign$/);
  await expect(pill(a.page)).toHaveText('Synced');

  // Phone B gets the open receipt from the log. The list opens an open receipt on its assign screen.
  await syncByReload(b.page);
  await openTab(b.page, 'Expenses');
  await b.page.getByRole('link', { name: /^Pizza night, / }).click();
  await expect(b.page.getByRole('heading', { level: 1, name: 'Assign items' })).toBeVisible();

  const line = (page: Page, name: string) =>
    page.getByRole('button', { name: new RegExp(`^${escapeRegExp(name)}, `) });

  // Both phones tap at the same time. Carbonara is shared: both taps stay.
  await Promise.all([
    (async () => {
      await line(a.page, 'Margherita').click();
      await line(a.page, 'Carbonara').click();
      await line(a.page, 'Adjustment').click();
    })(),
    (async () => {
      await line(b.page, 'Carbonara').click();
      await line(b.page, 'Red wine').click();
    })(),
  ]);

  // Both phones show the same state: every line has someone and the receipt counts.
  for (const device of [a, b]) {
    await expect(
      device.page.getByText('All items are assigned. This receipt counts.'),
    ).toBeVisible();
    await expect(line(device.page, 'Carbonara')).toHaveAccessibleName(/Ana and Ben/);
  }

  // The balances match on both phones. Ana paid 46.00 and her share is 20.75, so Ben owes her 25.25.
  const expected = { Ana: 2525, Ben: -2525, Chloe: 0 };
  for (const device of [a, b]) {
    await openTab(device.page, 'Balances');
    await expectBalances(device.page, expected);
  }

  // Ben settles with Ana, and both phones show everything settled.
  await b.page.getByRole('link', { name: /^Ben pays Ana/ }).click();
  await expect(b.page.getByLabel('Amount to pay')).toHaveValue('25.25');
  await b.page.getByRole('button', { name: 'Mark as paid' }).click();
  await expect(b.page.getByRole('heading', { level: 1, name: 'Balances' })).toBeVisible();
  await expect(pill(b.page)).toHaveText('Synced');
  await expectBalances(b.page, { Ana: 0, Ben: 0, Chloe: 0 });
  await syncByReload(a.page);
  await openTab(a.page, 'Balances');
  await expectBalances(a.page, { Ana: 0, Ben: 0, Chloe: 0 });
});

test('a quota refusal and a busy refusal say what to do and let the member enter items by hand', async ({
  newDevice,
  watch,
  setScan,
}) => {
  await setScan({ on: true, answer: MODEL_ANSWER });
  // The browser logs a refused request (429, 503) as a console error. These two are expected here.
  watch.allowConsole.push(/status of (429|503)/);
  const { a } = await startFlat(newDevice, watch);
  let refusal: { status: number; code: string; retry: string } = {
    status: 429,
    code: 'scan_quota_exceeded',
    retry: '7200',
  };
  await a.page.route('**/v1/groups/*/scan', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    return route.fulfill({
      status: refusal.status,
      headers: { 'Retry-After': refusal.retry, 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: { code: refusal.code, message: 'refused' } }),
    });
  });

  await openAddExpense(a.page);
  await a.page.getByRole('link', { name: 'Scan receipt' }).click();
  // External LLM only: turn it on, then turn on-device OCR off.
  await a.page.getByRole('button', { name: 'External LLM' }).click();
  await a.page.getByRole('button', { name: 'On-device OCR' }).click();
  await a.page.getByTestId('scan-file-input').setInputFiles(IMAGE);
  const alert = a.page.getByRole('alert').filter({ hasText: 'scans for today' });
  await expect(alert).toContainText('This group has used its 1000 scans for today.');
  await expect(alert).toContainText('You can scan again in about 2 hours.');
  await expect(a.page.getByRole('button', { name: 'Enter the items by hand' })).toBeVisible();

  // Busy: it gives a retry time, and "Try again" goes back to the camera view.
  refusal = { status: 503, code: 'scan_busy', retry: '15' };
  await a.page.getByRole('button', { name: 'Back to add expense' }).click();
  await a.page.getByRole('link', { name: 'Scan receipt' }).click();
  // External LLM only: turn it on, then turn on-device OCR off.
  await a.page.getByRole('button', { name: 'External LLM' }).click();
  await a.page.getByRole('button', { name: 'On-device OCR' }).click();
  await a.page.getByTestId('scan-file-input').setInputFiles(IMAGE);
  const busy = a.page.getByRole('alert').filter({ hasText: 'Many people are scanning' });
  await expect(busy).toContainText('Try again in about 15 seconds.');
  await a.page.getByRole('button', { name: 'Try again' }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Scan receipt' })).toBeVisible();
  // "Try again" keeps the choice: External LLM only.
  await expect(a.page.getByRole('button', { name: 'External LLM' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(a.page.getByRole('button', { name: 'On-device OCR' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await a.page.getByTestId('scan-file-input').setInputFiles(IMAGE);
  await expect(busy).toBeVisible();

  // The way forward: the same review screen, empty. A receipt typed by hand saves and opens assign.
  await a.page.getByRole('button', { name: 'Enter the items by hand' }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Check the receipt' })).toBeVisible();
  await expect(a.page.getByLabel('Item name', { exact: true })).toHaveCount(1);
  await expect(a.page.getByLabel('Item name', { exact: true })).toHaveValue('');
  await a.page.getByLabel('Item name', { exact: true }).fill('Coffee');
  await a.page.getByLabel('Price', { exact: true }).fill('3.20');
  await a.page.getByLabel('Description').fill('Coffee run');
  await a.page.getByRole('button', { name: 'Save and choose who had what' }).click();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Assign items' })).toBeVisible();
});

test('a failed scan on the server ends with a message and the by hand way', async ({
  newDevice,
  watch,
  setScan,
}) => {
  await setScan({ on: true, failure: 'timeout' });
  const { a } = await startFlat(newDevice, watch);
  await openAddExpense(a.page);
  await a.page.getByRole('link', { name: 'Scan receipt' }).click();
  // External LLM only: turn it on, then turn on-device OCR off.
  await a.page.getByRole('button', { name: 'External LLM' }).click();
  await a.page.getByRole('button', { name: 'On-device OCR' }).click();
  await a.page.getByTestId('scan-file-input').setInputFiles(IMAGE);
  await expect(
    a.page.getByRole('alert').filter({ hasText: 'Try again with a clear' }),
  ).toBeVisible();
  await expect(a.page.getByRole('button', { name: 'Enter the items by hand' })).toBeVisible();
});
