import type { Page } from '@playwright/test';
import {
  expenseRows,
  activityEntry,
  addDays,
  expectBalances,
  londonToday,
  openTab,
  pickFormDate,
  pickInSheet,
  readBalances,
  serverLog,
  startFlat,
  syncByReload,
} from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

/** A date as `YYYY-MM-DD`. Month and day may overflow: Date.UTC moves them to the right date. */
function iso(year: number, month: number, day: number): string {
  return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
}

/** The clock instant at noon UTC of a date, as the worker tick gets it. The group zone is London. */
function noon(date: string): string {
  return `${date}T12:00:00.000Z`;
}

/** The date `k` months later. A day that the month lacks moves to the month end (D18). */
function addMonths(date: string, k: number): string {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  const monthEnd = new Date(Date.UTC(year, month + k, 0)).getUTCDate();
  return iso(year, month + k, Math.min(day, monthEnd));
}

/** Waits until the server log holds an event of this type (the pill can say Synced too early). */
async function expectOnServer(
  apiUrl: string,
  link: Parameters<typeof serverLog>[1],
  type: string,
): Promise<void> {
  await expect
    .poll(async () => (await serverLog(apiUrl, link)).some((e) => e.type === type), {
      message: `${type} on the server`,
    })
    .toBe(true);
}

/**
 * The Expenses list: the aria-label of each row ("Rent, £ 90.00, 1 Sep"), newest first. The list
 * has one group for each day, so the rows of every group are read in page order.
 */
async function expenseLabels(page: Page): Promise<string[]> {
  await openTab(page, 'Expenses');
  return expenseRows(page).evaluateAll((links) =>
    links.map((a) => a.getAttribute('aria-label') ?? ''),
  );
}

/** Moves the phones to the worker's time: a run counts, and is not upcoming, from its date. */
async function phonesAt(pages: Page[], now: string): Promise<void> {
  for (const page of pages) await page.clock.setFixedTime(new Date(now));
}

/** The label that the app shows for dates, made by the same browser, oldest date first. */
async function dateLabels(page: Page, dates: string[]): Promise<string[]> {
  return page.evaluate((list) => {
    const thisYear = new Date().getFullYear();
    return list.map((date) => {
      const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
      return new Intl.DateTimeFormat('en-GB', {
        day: 'numeric',
        month: 'short',
        ...(y === thisYear ? {} : { year: 'numeric' as const }),
        timeZone: 'UTC',
      }).format(new Date(Date.UTC(y, m - 1, d)));
    });
  }, dates);
}

/** Both phones list the expected run dates, in date order (the list shows newest first). */
async function expectRuns(pages: Page[], dates: string[]): Promise<void> {
  const expected = await dateLabels(pages[0] as Page, dates);
  for (const page of pages) {
    await expect
      .poll(
        async () =>
          (await expenseLabels(page))
            .map(
              (l) =>
                l
                  .replace(/, Recurring$/, '')
                  .split(', ')
                  .slice(-1)[0],
            )
            .reverse(),
        {
          message: 'expense dates, oldest first',
        },
      )
      .toEqual(expected);
    const labels = await expenseLabels(page);
    expect(labels.every((l) => l.startsWith('Rent, £\u202f90.00, '))).toBe(true);
  }
}

test('a monthly bill catches up three runs, pauses, and resumes from a date', async ({
  newDevice,
  watch,
  apiUrl,
  runWorkerTick,
}) => {
  const { a, b, link } = await startFlat(newDevice, watch);
  // The group starts today, so no member is active before today (D15). The first date is today.
  // The worker clock runs ahead instead: the first tick is one day short of three months after
  // the first date, so exactly three runs are due. The others are one month apart each.
  const first = londonToday();
  const runs = [first, addMonths(first, 1), addMonths(first, 2)];
  const afterThree = addDays(addMonths(first, 3), -1);
  const missed = addMonths(first, 3);
  const resumeFrom = addMonths(first, 4);

  // Device A sets up the bill in More, Recurring bills.
  await openTab(a.page, 'More');
  await a.page.getByRole('link', { name: 'Recurring bills' }).click();
  await expect(
    a.page.getByText('Adds an expense by itself, for example rent every month.'),
  ).toBeVisible();
  await a.page.getByRole('button', { name: 'New recurring bill' }).click();
  await a.page.getByLabel('Amount', { exact: true }).fill('90.00');
  await a.page.getByLabel('Description').fill('Rent');
  // A new bill splits among nobody until people are added.
  await a.page.getByRole('button', { name: 'Add everyone to the split' }).click();
  await pickFormDate(a.page, first, 'First date');
  await expect(a.page.getByRole('heading', { name: 'Next 3 dates' })).toBeVisible();
  await a.page.getByRole('button', { name: 'Save recurring bill' }).click();
  await expect(a.page.getByText('The recurring bill Rent was saved.')).toBeVisible();
  await expectOnServer(apiUrl, link, 'recurring.created');

  // The first tick posts the three missed runs.
  const first1 = await runWorkerTick(noon(afterThree), link.groupId);
  expect(first1).toMatchObject({ posted: 3, failures: [] });
  await phonesAt([a.page, b.page], noon(afterThree));

  await syncByReload(a.page);
  await syncByReload(b.page);
  await expectRuns([a.page, b.page], runs);
  for (const page of [a.page, b.page]) {
    // Each run has the grey repeat mark after its title (gap 62).
    await expect(page.locator('.expense-row__head .expense-row__mark')).toHaveCount(3);
    await openTab(page, 'Balances');
    await expectBalances(page, { Ana: 18000, Ben: -9000, Chloe: -9000 });
  }
  const onA = await readBalances(a.page);
  expect(Object.values(onA).reduce((x, y) => x + y, 0)).toBe(0);

  // The server holds three system posts. The activity log names the author.
  const posted = (await serverLog(apiUrl, link)).filter((e) => e.type === 'expense.created');
  expect(posted.map((e) => e.device_id)).toEqual(['system', 'system', 'system']);
  await openTab(a.page, 'Activity');
  await expect(activityEntry(a.page, 'Balance added Rent').first()).toBeVisible();

  // A second tick with the same clock adds nothing.
  expect(await runWorkerTick(noon(afterThree), link.groupId)).toMatchObject({ posted: 0 });

  // A pauses the bill. A later tick adds nothing, even though a run is due by then.
  await openTab(a.page, 'More');
  await a.page.getByRole('link', { name: 'Recurring bills' }).click();
  await a.page.getByRole('link', { name: /Rent/ }).click();
  await a.page.getByRole('button', { name: 'Pause Rent' }).click();
  await expect(a.page.getByText('Rent is paused.')).toBeVisible();
  await expectOnServer(apiUrl, link, 'recurring.paused');
  expect(await runWorkerTick(noon(addDays(missed, 1)), link.groupId)).toMatchObject({ posted: 0 });

  // A resumes from the fourth run. The run in between was due while the bill was paused, so it
  // never posts. The tick one day after the fourth run posts that one run, once.
  await a.page.getByRole('link', { name: /Rent/ }).click();
  await a.page.getByRole('button', { name: 'Resume Rent' }).click();
  await expect(
    a.page.getByText('Runs before this date are skipped.', { exact: false }),
  ).toBeVisible();
  await pickInSheet(a.page, 'Resume from', resumeFrom);
  await expectOnServer(apiUrl, link, 'recurring.resumed');
  const later = noon(addDays(resumeFrom, 1));
  expect(await runWorkerTick(later, link.groupId)).toMatchObject({ posted: 1, failures: [] });
  expect(await runWorkerTick(later, link.groupId)).toMatchObject({ posted: 0 });
  await phonesAt([a.page, b.page], later);

  await syncByReload(a.page);
  await syncByReload(b.page);
  await expectRuns([a.page, b.page], [...runs, resumeFrom]);
  for (const page of [a.page, b.page]) {
    await openTab(page, 'Balances');
    await expectBalances(page, { Ana: 24000, Ben: -12000, Chloe: -12000 });
  }
  const types = (await serverLog(apiUrl, link))
    .map((e) => e.type)
    .filter((t) => t.startsWith('recurring.'));
  expect(types).toEqual(['recurring.created', 'recurring.paused', 'recurring.resumed']);
});
