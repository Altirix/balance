import { expectAccessible } from '../support/axe.ts';
import { addExpense, leaveSheet, openTab, startFlat } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/*
 * axe (WCAG 2.2 AA) on the main screens, in light and dark. A new screen gets a line here.
 * Screens with a camera or a scan are covered by their own specs, not this one.
 */
for (const colorScheme of ['light', 'dark'] as const) {
  test(`the main screens pass axe in ${colorScheme} mode`, async ({ newDevice, watch }) => {
    const { a } = await startFlat(newDevice, watch);
    const page = a.page;
    await page.emulateMedia({ colorScheme });

    await openTab(page, 'Expenses');
    await addExpense(page, { title: 'Groceries', amount: '48.00', paidBy: 'Ana' });

    await openTab(page, 'Balances');
    await expectAccessible(page, 'Balances');
    await openTab(page, 'Expenses');
    await expectAccessible(page, 'Expenses');
    await openTab(page, 'Activity');
    await expectAccessible(page, 'Activity');
    await openTab(page, 'Summaries');
    await expectAccessible(page, 'Summaries');
    await openTab(page, 'More');
    await expectAccessible(page, 'More');

    await openTab(page, 'Expenses');
    await page.getByRole('link', { name: 'Add expense' }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Add expense' })).toBeVisible();
    await expectAccessible(page, 'Add expense');
    await leaveSheet(page);

    await page.goto('/');
    await expectAccessible(page, 'Start page');
  });
}
