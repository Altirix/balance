import type { Page } from '@playwright/test';
import {
  addExpense,
  downloadFile,
  joinAs,
  openTab,
  pill,
  startFlat,
  goOffline,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/** Counts the rows of the device database that hold group data (one group per phone here). */
async function localGroupRows(page: Page): Promise<Record<string, number>> {
  return page.evaluate(
    () =>
      new Promise<Record<string, number>>((ok, fail) => {
        const open = indexedDB.open('balance');
        open.onerror = () => fail(new Error('cannot open the device database'));
        open.onsuccess = () => {
          const db = open.result;
          const names = ['groups', 'events', 'outbox', 'attachments', 'conflicts'];
          const tx = db.transaction(names, 'readonly');
          const counts: Record<string, number> = {};
          for (const name of names) {
            const request = tx.objectStore(name).count();
            request.onsuccess = () => {
              counts[name] = request.result;
            };
          }
          tx.oncomplete = () => {
            db.close();
            ok(counts);
          };
          tx.onerror = () => fail(new Error('cannot read the device database'));
        };
      }),
  );
}

const DELETED = 'This group was deleted';

test('a member deletes the group: online phones lose the data, an offline phone with unsent changes exports a copy first', async ({
  newDevice,
  watch,
  apiUrl,
}) => {
  const { a, b, link } = await startFlat(newDevice, watch);
  const c = await newDevice('C');
  await joinAs(c, link, 'Chloe');
  await expect(pill(b.page)).toHaveText('Synced');
  await expect(pill(c.page)).toHaveText('Synced');
  // Expected here: requests that fail offline, and the 410 answers after the delete.
  watch.allowConsole.push(
    /Failed to load resource: net::ERR_INTERNET_DISCONNECTED/,
    /Failed to load resource: the server responded with a status of 410/,
  );

  // C goes offline and adds an expense that waits on the phone.
  await goOffline(c.page);
  await openTab(c.page, 'Expenses');
  await addExpense(c.page, { title: 'Taxi', amount: '30.00', paidBy: 'Chloe' });
  await expect(pill(c.page)).toContainText('1 waiting');

  // A deletes the group from Settings. The button waits for the exact group name.
  await openTab(a.page, 'More');
  await a.page.getByRole('link', { name: 'Settings and privacy' }).click();
  await a.page.getByRole('button', { name: /^Delete group/ }).click();
  const dialog = a.page.getByRole('alertdialog');
  await expect(dialog.getByLabel('Group name')).toHaveAttribute('placeholder', 'Type “Flat 12”');
  await expect(dialog.getByRole('link', { name: 'Export the data first' })).toBeVisible();
  const submit = dialog.getByRole('button', { name: 'Delete for everyone' });
  await dialog.getByLabel('Group name').fill('Flat 1');
  await expect(submit).toBeDisabled();
  await dialog.getByLabel('Group name').fill('Flat 12');
  await submit.click();
  await expect(a.page.getByRole('heading', { name: DELETED })).toBeVisible();

  // The server answers 410 to the last token, also on the events route.
  const gone = await fetch(`${apiUrl}/v1/groups/${link.groupId}/events?after=0`, {
    headers: { Authorization: `Bearer ${link.token}` },
  });
  expect(gone.status).toBe(410);

  // B is online: the live stream closes and B lands on the deleted screen without a reload.
  await expect(b.page.getByRole('heading', { name: DELETED })).toBeVisible();
  await expect
    .poll(() => localGroupRows(b.page))
    .toEqual({
      groups: 0,
      events: 0,
      outbox: 0,
      attachments: 0,
      conflicts: 0,
    });

  // C comes back online: its push gets 410. C has an unsent change, so the data stays until C
  // exports a copy and removes it (T7). Sync is stopped for the group.
  await c.context.setOffline(false);
  await expect(c.page.getByRole('heading', { name: DELETED })).toBeVisible();
  await expect(c.page.getByText('1 change on this device was never sent.')).toBeVisible();
  await expect(await localGroupRows(c.page)).toMatchObject({ groups: 1, outbox: 1 });
  const copy = await downloadFile(c.page, 'Export my copy');
  expect(copy.name).toMatch(/^flat-12-copy-\d{4}-\d{2}-\d{2}\.json$/);
  expect(copy.text).toContain('Taxi');
  await c.page.getByRole('button', { name: 'Remove from this device' }).click();
  await expect
    .poll(() => localGroupRows(c.page))
    .toEqual({
      groups: 0,
      events: 0,
      outbox: 0,
      attachments: 0,
      conflicts: 0,
    });

  // OK leads to the start screen, which offers no group to open.
  await c.page.getByRole('button', { name: 'OK' }).click();
  await expect(c.page.getByRole('link', { name: 'Create group' })).toBeVisible();
  await expect(c.page.getByRole('link', { name: /^Open / })).toHaveCount(0);
  await a.page.getByRole('button', { name: 'OK' }).click();
  await expect(a.page.getByRole('link', { name: /^Open / })).toHaveCount(0);
});
