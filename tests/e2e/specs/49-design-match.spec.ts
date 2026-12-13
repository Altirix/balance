import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser, Locator, Page } from '@playwright/test';
import {
  BOARDS_DIR,
  loadDesignMap,
  matcher,
  type DesignElement,
  type DesignScreen,
} from '@balance/tools-ci/design-map';
import { addExpense, leaveSheet, openMember, openTab, startFlat } from '../support/app.ts';
import { expect, test, type Device } from '../support/fixtures.ts';

/*
 * Each board in design/screens.json lists what it shows. This spec opens the screen in the app
 * and looks for each element. A missing element fails (softly, so one run lists them all). An element marked `drift` (the app does
 * not match the board yet) is reported, and fails once the app shows it, so its note goes.
 *
 * With DESIGN_COMPARE_DIR set (CI does this on pull requests), it also saves one picture per
 * screen: the app on the left, the board on the right, for a person to compare before merge.
 */

const COMPARE_DIR = process.env.DESIGN_COMPARE_DIR;

type Reach = (page: Page) => Promise<void>;

/** Opens a tab, first coming back into the group from a page outside it (the start page). */
async function tab(page: Page, name: Parameters<typeof openTab>[1]): Promise<void> {
  if ((await page.getByRole('navigation', { name: 'Main' }).count()) === 0)
    await page.goto('/group');
  await openTab(page, name);
}

const REACH: Record<string, Reach> = {
  landing: async (page) => {
    await page.goto('/');
  },
  balances: async (page) => {
    await tab(page, 'Balances');
  },
  'add-expense': async (page) => {
    await tab(page, 'Balances');
    await page.getByRole('link', { name: 'Add expense' }).first().click();
  },
  'settle-up': async (page) => {
    await tab(page, 'Balances');
    await page.getByRole('link', { name: 'Settle up' }).click();
  },
  member: async (page) => {
    await tab(page, 'Balances');
    await openMember(page, 'Ben');
  },
  expenses: async (page) => {
    await tab(page, 'Expenses');
  },
  'expenses-search-open': async (page) => {
    await tab(page, 'Expenses');
    await page.getByRole('searchbox', { name: 'Search expenses' }).focus();
  },
  activity: async (page) => {
    await tab(page, 'Activity');
  },
  summaries: async (page) => {
    await tab(page, 'Summaries');
  },
  more: async (page) => {
    await tab(page, 'More');
  },
};

/** Screens reached on a phone that has not joined yet. */
const FRESH_PHONE = new Set(['who-are-you']);

function locate(page: Page, element: DesignElement): Locator {
  if (element.text !== undefined) return page.getByText(matcher(element.text));
  const name = matcher(element.name ?? '');
  return page.getByRole(element.role as Parameters<Page['getByRole']>[0], {
    name,
    exact: typeof name === 'string' ? true : undefined,
    level: element.level,
  });
}

function describeElement(element: DesignElement): string {
  return element.text === undefined
    ? `${element.role} "${element.name}"`
    : `text "${element.text}"`;
}

async function checkScreen(page: Page, screen: DesignScreen): Promise<void> {
  const required = (screen.elements ?? []).filter((e) => e.drift === undefined);
  for (const element of required) {
    await expect
      .soft(
        locate(page, element).first(),
        `${screen.id} (board ${screen.boards.light}): ${describeElement(element)}`,
      )
      .toBeVisible({ timeout: 5_000 });
  }
  for (const element of (screen.elements ?? []).filter((e) => e.drift !== undefined)) {
    test.info().annotations.push({
      type: 'design drift',
      description: `${screen.id}: ${element.drift ?? ''}`,
    });
    expect
      .soft(
        await locate(page, element).count(),
        `${screen.id}: the app now shows ${describeElement(element)}. Remove its "drift" note in design/screens.json`,
      )
      .toBe(0);
  }
}

async function sideBySide(browser: Browser, page: Page, screen: DesignScreen): Promise<void> {
  if (COMPARE_DIR === undefined || COMPARE_DIR === '') return;
  mkdirSync(COMPARE_DIR, { recursive: true });
  const png = (data: Buffer) => `data:image/png;base64,${data.toString('base64')}`;
  const app = png(await page.screenshot());
  const board = png(readFileSync(join(BOARDS_DIR, `${screen.boards.light}.png`)));
  const sheet = await browser.newPage({ viewport: { width: 840, height: 960 } });
  await sheet.setContent(
    `<body style="margin:0;padding:12px;display:flex;gap:36px;font:13px system-ui;background:#eee">` +
      `<figure style="margin:0"><figcaption>App: ${screen.route}</figcaption><img src="${app}"></figure>` +
      `<figure style="margin:0"><figcaption>Board: ${screen.boards.light}</figcaption><img src="${board}"></figure></body>`,
  );
  await sheet.screenshot({ path: join(COMPARE_DIR, `${screen.id}.png`), fullPage: true });
  await sheet.close();
}

const checked = loadDesignMap().screens.filter((s) => (s.elements ?? []).length > 0);

test('every board with elements has a way to reach its screen', () => {
  const unreachable = checked
    .map((s) => s.id)
    .filter((id) => REACH[id] === undefined && !FRESH_PHONE.has(id));
  expect(unreachable, 'add a REACH entry in specs/49-design-match.spec.ts').toEqual([]);
});

test('the app shows what each design board shows', async ({ browser, newDevice, watch }) => {
  test.setTimeout(180_000);
  const { a, link } = await startFlat(newDevice, watch);
  const page = a.page;
  await openTab(page, 'Expenses');
  await addExpense(page, { title: 'Groceries', amount: '48.00', paidBy: 'Ben' });

  for (const screen of checked) {
    const reach = REACH[screen.id];
    if (reach === undefined) continue;
    await test.step(screen.id, async () => {
      await reach(page);
      await checkScreen(page, screen);
      await sideBySide(browser, page, screen);
      if (await page.getByRole('link', { name: /^Back/ }).count()) await leaveSheet(page);
    });
  }

  const fresh: Device = await newDevice('C');
  await fresh.page.goto(link.url);
  for (const screen of checked.filter((s) => FRESH_PHONE.has(s.id))) {
    await test.step(screen.id, async () => {
      await checkScreen(fresh.page, screen);
      await sideBySide(browser, fresh.page, screen);
    });
  }
});
