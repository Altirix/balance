import {
  addExpense,
  addPaymentDetail,
  expectBalances,
  openMember,
  openTab,
  pill,
  startFlat,
  syncByReload,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

test('pay link with the amount, then a partial "Mark as paid?" shows on both phones', async ({
  newDevice,
  watch,
}) => {
  const { a, b } = await startFlat(newDevice, watch);

  // Ana saves her payment details on phone A.
  await openTab(a.page, 'More');
  await a.page.getByRole('link', { name: 'Members' }).click();
  await a.page.getByRole('button', { name: 'Manage Ana' }).click();
  await addPaymentDetail(a.page, 'PayPal.me name', '@AnnaLee');
  await addPaymentDetail(a.page, 'Monzo.me name', 'anna-lee');
  await addPaymentDetail(a.page, 'IBAN', 'gb29 nwbk 6016 1331 9268 19');

  await openTab(a.page, 'Expenses');
  await addExpense(a.page, { title: 'Groceries', amount: '48.00', paidBy: 'Ana' });
  await expect(pill(a.page)).toHaveText('Synced');

  // Ben opens Ana from her balance row, sees Pay, and opens the pay screen.
  await syncByReload(b.page);
  await openTab(b.page, 'Balances');
  await expectBalances(b.page, { Ana: 3200, Ben: -1600, Chloe: -1600 });
  await openMember(b.page, 'Ana');
  await b.page.getByRole('link', { name: /^Pay Ana / }).click();
  await expect(b.page.getByRole('heading', { level: 1, name: 'Pay' })).toBeVisible();
  await expect(b.page.getByLabel('Amount to send')).toHaveValue('16.00');

  // Ana saved her details a moment ago, so the notice shows, with an alert role (T2).
  const changed = b.page
    .getByRole('alert')
    .filter({ hasText: 'Payment details changed by Ana on' });
  await expect(changed).toContainText('Check them with Ana before you pay.');

  // The links hold the amount. The test reads the href and never opens the outside site.
  const paypal = b.page.getByRole('link', { name: 'Pay with PayPal' });
  await expect(paypal).toHaveAttribute('href', 'https://www.paypal.me/AnnaLee/16.00GBP');
  await expect(paypal).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(b.page.getByRole('link', { name: 'Pay with Monzo' })).toHaveAttribute(
    'href',
    'https://monzo.me/anna-lee/16.00?d=Settling%20up',
  );
  await expect(b.page.getByText('GB29 NWBK 6016 1331 9268 19')).toBeVisible();
  const payUrl = b.page.url();

  // A changed amount changes the link.
  await b.page.getByLabel('Amount to send').fill('10.00');
  await expect(paypal).toHaveAttribute('href', 'https://www.paypal.me/AnnaLee/10.00GBP');
  expect(b.page.url()).toBe(payUrl);

  // "Mark as paid?" with a partial amount.
  await b.page.getByRole('button', { name: 'Mark as paid' }).click();
  await expect(b.page.getByRole('heading', { name: 'Mark as paid?' })).toBeVisible();
  await expect(b.page.getByLabel('Amount paid')).toHaveValue('10.00');
  await b.page.getByLabel('Amount paid').fill('10.00');
  await b.page.getByRole('button', { name: 'Yes, mark as paid' }).click();
  await expect(b.page.getByRole('heading', { level: 1, name: /^Hi, / })).toBeVisible();
  await expect(pill(b.page)).toHaveText('Synced');

  const expected = { Ana: 2200, Ben: -600, Chloe: -1600 };
  await expectBalances(b.page, expected);
  await expect(b.page.getByRole('link', { name: /^Ben paid Ana £.10\.00, / })).toBeVisible();

  // The other phone shows the same balances.
  await syncByReload(a.page);
  await openTab(a.page, 'Balances');
  await expectBalances(a.page, expected);
  await expect(a.page.getByRole('link', { name: /^Ben paid Ana £.10\.00, / })).toBeVisible();

  // Ben edits the details of Ana. The form warns and asks to confirm before it saves (T2).
  await openTab(b.page, 'More');
  await b.page.getByRole('link', { name: 'Members' }).click();
  await b.page.getByRole('button', { name: 'Manage Ana' }).click();
  await b.page.getByRole('button', { name: /^Monzo\.me name/ }).click();
  const sheet = b.page.getByRole('dialog', { name: 'Monzo.me name' });
  await sheet.getByLabel('Monzo.me name').fill('ben-was-here');
  await expect(sheet.getByText('You are changing the payment details of Ana.')).toBeVisible();
  await sheet.getByRole('button', { name: 'Save payment detail' }).click();
  await expect(sheet.getByText('Save these changes to the payment details of Ana?')).toBeVisible();
  await sheet.getByRole('button', { name: 'Yes, change them' }).click();
  await expect(b.page.getByText('Payment details saved.')).toBeVisible();
  await expect(pill(b.page)).toHaveText('Synced');

  // The pay screen now says that Ben changed them.
  await openTab(b.page, 'Balances');
  await openMember(b.page, 'Ana');
  await b.page.getByRole('link', { name: /^Pay Ana / }).click();
  await expect(
    b.page.getByRole('alert').filter({ hasText: 'Payment details changed by Ben on' }),
  ).toBeVisible();
});
