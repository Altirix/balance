import { readFile } from 'node:fs/promises';
import { expect, type Locator, type Page } from '@playwright/test';
import type { Device, Watch } from './fixtures.ts';

/** Escape text for use inside a RegExp. */
export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The sync pill (`role=status`, named "Sync status"). */
/**
 * Picks an option of the app's dropdown (Paid by, Currency, Match for …): taps the field, then the
 * option by its words.
 */
export async function chooseOption(trigger: Locator, option: string | RegExp): Promise<void> {
  await trigger.click();
  const exact = typeof option === 'string' ? { exact: true } : {};
  await trigger
    .page()
    .getByRole('listbox')
    .getByRole('option', { name: option, ...exact })
    .click();
}

export function pill(page: Page): Locator {
  return page.getByRole('status', { name: 'Sync status' });
}

/** Opens one of the five bottom tabs. */
export async function openTab(
  page: Page,
  tab: 'Balances' | 'Expenses' | 'Activity' | 'Summary' | 'More',
): Promise<void> {
  const nav = page.getByRole('navigation', { name: 'Group' });
  // An expense and its Assign items are full-screen sheets too (boards ExpenseDetail, Scan): Back
  // first, from Assign items over the expense.
  if ((await nav.count()) === 0 && /\/expenses\/[^/]+(\/assign)?$/.test(page.url())) {
    await leaveSheet(page);
  }
  const link = nav.getByRole('link', { name: tab });
  await link.click();
  // Not every tab titles itself with its name (Balances greets you; Summary shows the group).
  await expect(link).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

/**
 * A screen's own Back (up to its parent), not the tabs' "Back to previous screen" (a step back in
 * the history).
 */
export const SCREEN_BACK = /^Back(?! to previous screen)/;

/**
 * Leaves a full-screen sheet (Add expense, Edit expense, Settle up, D44) with its Back control.
 * Sheets have no tab bar, so a test leaves one before it opens a tab.
 */
export async function leaveSheet(page: Page): Promise<void> {
  // Back sits in the header pill (the banner landmark), beside the screen title; the 404 page of
  // a record that went has its "Back to …" button in the page instead.
  const bar = page.getByRole('banner');
  const back = bar
    .getByRole('link', { name: SCREEN_BACK })
    .or(bar.getByRole('button', { name: SCREEN_BACK }))
    .or(page.getByRole('main').getByRole('link', { name: SCREEN_BACK }));
  const nav = page.getByRole('navigation', { name: 'Group' });
  await back.first().click();
  // Edit expense and Assign items go back to the expense detail, itself a sheet (board
  // ExpenseDetail): once more.
  await page.waitForURL((url) => !/\/expenses\/[^/]+\/(edit|assign)$/.test(url.pathname));
  if (/^\/expenses\/[^/]+$/.test(new URL(page.url()).pathname)) await back.first().click();
  await expect(nav).toBeVisible();
}

/**
 * The category chosen now: the checked chip (recurring bills), or the Category row of the expense
 * form's Details card ("Category: Food, change").
 */
export function chosenCategory(page: Page, name: string): Locator {
  return page
    .getByRole('radio', { name, exact: true, checked: true })
    .or(page.getByRole('button', { name: `Category: ${name}, change` }));
}

/** What opens the category sheet: "More…" on the chip row (recurring bills), or the Category row. */
export function categorySheetOpener(page: Page): Locator {
  return page
    .getByRole('button', { name: 'More categories' })
    .or(page.getByRole('button', { name: /^Category: .*, change$/ }));
}

/** Opens the sheet of the Category field and returns it. */
export async function openCategorySheet(page: Page): Promise<Locator> {
  await categorySheetOpener(page).click();
  const sheet = page.getByRole('dialog', { name: 'Category' });
  await expect(sheet).toBeVisible();
  return sheet;
}

/** Chooses a top-level category: opens the sheet, taps the entry, and the sheet closes. */
export async function pickCategory(page: Page, name: string): Promise<void> {
  const sheet = await openCategorySheet(page);
  await sheet.getByRole('option', { name, exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(chosenCategory(page, name)).toBeVisible();
}

/** Chooses a sub-category, listed under its parent in the sheet (D37). */
export async function pickSubcategory(page: Page, parent: string, sub: string): Promise<void> {
  const sheet = await openCategorySheet(page);
  await sheet
    .getByRole('group', { name: parent, exact: true })
    .getByRole('option', { name: sub, exact: true })
    .click();
  await expect(sheet).toBeHidden();
  await expect(chosenCategory(page, `${parent} › ${sub}`)).toBeVisible();
}

/**
 * The link shown in a link pill (the pill is a button that copies it): "Copy group link" after
 * create or restore, "Copy new group link" after a new link.
 */
export async function shownLink(page: Page, copyName = 'Copy group link'): Promise<string> {
  const text = await page.getByRole('button', { name: copyName, exact: true }).textContent();
  return (text ?? '').trim();
}

/** The group link parts: the app URL, the token, and the group ID. */
export interface GroupLink {
  url: string;
  token: string;
  groupId: string;
}

export function parseLink(url: string): GroupLink {
  const hash = new URLSearchParams(new URL(url).hash.slice(1));
  const token = hash.get('t');
  const groupId = hash.get('g');
  if (token === null || groupId === null) throw new Error('The link has no token or group ID');
  return { url, token, groupId };
}

/**
 * On More: opens Group link (the QR code and the link), asks for a new link, and returns it once
 * the sheet shows it.
 */
export async function getNewLink(page: Page): Promise<GroupLink> {
  await page.getByRole('button', { name: /^Group link/ }).click();
  await page
    .getByRole('dialog', { name: 'Group link' })
    .getByRole('button', { name: 'Get a new link' })
    .click();
  await page.getByRole('button', { name: 'Yes, get a new link' }).click();
  await expect(page.getByText(/^New link ready\./)).toBeVisible();
  return parseLink(await shownLink(page, 'Copy new group link'));
}

/** Device creates a group on the Create group form and returns the link from the share step. */
export async function createGroup(
  { page }: Pick<Device, 'page'>,
  input: { group: string; currency?: string; you: string; others: string[] },
  watch?: Watch,
): Promise<GroupLink> {
  await page.goto('/');
  await page.getByRole('link', { name: 'Create group' }).click();
  await page.getByLabel('Group name').fill(input.group);
  if (input.currency !== undefined) {
    await chooseOption(
      page.getByLabel('Currency', { exact: true }),
      new RegExp(`^${input.currency}\\b`),
    );
  }
  await page.getByLabel('Your name').fill(input.you);
  // "Add a member" adds the first row; Enter in the last one adds the next (docs/05 flow a).
  if (input.others.length > 0) await page.getByRole('button', { name: 'Add a member' }).click();
  for (const [index, name] of input.others.entries()) {
    const field = page.getByLabel(`Member ${index + 1}`, { exact: true });
    await field.fill(name);
    if (index < input.others.length - 1) await field.press('Enter');
  }
  await page.getByRole('button', { name: 'Create group' }).click();
  await expect(page.getByRole('heading', { name: 'Group created' })).toBeVisible();

  await page.getByRole('button', { name: 'Copy group link' }).click();
  await expect(page.getByText('Link copied.')).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  const shown = await shownLink(page);
  expect(copied).toBe(shown);
  const link = parseLink(shown);
  watch?.secrets.add(link.token);

  await page.getByRole('button', { name: 'Continue to group' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Hi, / })).toBeVisible();
  return link;
}

/** Device opens the link and picks `member` on "Who are you?". */
export async function joinAs(
  { page }: Pick<Device, 'page'>,
  link: GroupLink,
  member: string,
): Promise<void> {
  await page.goto(link.url);
  await expect(page.getByRole('heading', { name: 'Who are you?' })).toBeVisible();
  await page
    .getByRole('button', { name: new RegExp(`^${escapeRegExp(member)}, member since`) })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: /^Hi, / })).toBeVisible();
}

/**
 * Waits until the service worker controls the page (after the first visit it needs one reload,
 * because the worker does not claim open pages). Offline reload works only after this.
 */
export async function becomeOfflineReady(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
  await expect(page.getByRole('heading', { level: 1, name: /^Hi, / })).toBeVisible();
}

/** Name of the mark that the app sets when it has fetched its screens (`SCREENS_PRELOADED_MARK`). */
const SCREENS_PRELOADED_MARK = 'balance:screens-preloaded';

/**
 * Takes a phone offline once it has everything it needs to work offline: its service worker has
 * finished installing and the page has fetched its screens. Going offline in the middle of either
 * fails downloads, and each one is a console error.
 */
export async function goOffline(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(
    (mark) => performance.getEntriesByName(mark).length > 0,
    SCREENS_PRELOADED_MARK,
  );
  await page.context().setOffline(true);
}

export interface ExpenseInput {
  title: string;
  amount: string;
  /** Member name in the "Paid by" list. Leave out to keep the default (this device's member). */
  paidBy?: string;
  /** Shares split by member name (D50). Leave out for the default equal split. */
  shares?: Record<string, string>;
}

/** Taps the add button of the current screen (empty states say "Add the first expense"). */
async function clickAddExpense(page: Page): Promise<void> {
  await page
    .getByRole('link', { name: /^Add (the first )?expense$/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'New expense' })).toBeVisible();
}

/** Opens Add expense from the Expenses tab. */
export async function openAddExpense(page: Page): Promise<void> {
  await openTab(page, 'Expenses');
  await clickAddExpense(page);
}

/** A new expense starts with nobody in the split: the Everyone chip adds all who can join. */
export async function addEveryoneToSplit(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Add everyone to the split' }).click();
}

/** Opens Add expense, types the amount and the description, and splits among everyone. */
export async function startExpense(page: Page, title: string, amount: string): Promise<void> {
  await openAddExpense(page);
  await page.getByLabel('Amount', { exact: true }).fill(amount);
  await page.getByLabel('Description').fill(title);
  await addEveryoneToSplit(page);
}

/** Opens Scan receipt from Add expense. */
export async function openScan(page: Page): Promise<void> {
  await openAddExpense(page);
  await page.getByRole('link', { name: 'Scan receipt' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Read a receipt' })).toBeVisible();
}

/** A tap target: one receipt line. Its name is "Pizza, £ 12.00, Ana and Ben". */
export function receiptLine(page: Page, name: string): Locator {
  return page.getByRole('button', { name: new RegExp(`^${escapeRegExp(name)}, `) });
}

/** Picks a currency on the open form; the form remembers the last one, so this may do nothing. */
export async function pickCurrency(page: Page, code: string): Promise<void> {
  const button = page.getByRole('button', { name: /^Currency: / });
  if ((await button.getAttribute('aria-label'))?.includes(code)) return;
  await button.click();
  await page.getByRole('combobox', { name: 'Search currencies' }).fill(code);
  await page.getByRole('option', { name: new RegExp(`${code},`) }).click();
}

/** Opens More, then Categories. */
export async function openCategories(page: Page): Promise<void> {
  await openTab(page, 'More');
  await page.getByRole('main').getByRole('link', { name: 'Categories', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Categories' })).toBeVisible();
}

/** Opens the budget sheet of Whole group, or of a category from its page (gap 97). */
export async function openBudgetSheet(page: Page, scope: string): Promise<Locator> {
  await openCategories(page);
  if (scope === 'Whole group') {
    await page.getByRole('button', { name: /^Whole group/ }).click();
    return page.getByRole('dialog', { name: 'Group budget' });
  }
  await page.getByRole('link', { name: new RegExp(`^${escapeRegExp(scope)}`) }).click();
  await page.getByRole('button', { name: /^Monthly budget/ }).click();
  return page.getByRole('dialog', { name: `${scope} budget` });
}

/** Sets a monthly budget from the category pages. */
export async function setBudget(page: Page, scope: string, amount: string): Promise<void> {
  const sheet = await openBudgetSheet(page, scope);
  await sheet.getByLabel('Amount', { exact: true }).fill(amount);
  await sheet.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByText(`The budget for ${scope} was saved.`)).toBeVisible();
}

/** Opens Add expense, fills the form, saves, and waits for the Expenses list. */
export async function addExpense(page: Page, input: ExpenseInput): Promise<void> {
  await clickAddExpense(page);
  await page.getByLabel('Amount', { exact: true }).fill(input.amount);
  await page.getByLabel('Description').fill(input.title);
  if (input.paidBy !== undefined)
    await chooseOption(page.getByLabel('Paid by', { exact: true }), input.paidBy);
  await addEveryoneToSplit(page);
  if (input.shares !== undefined) {
    // The split card on the form (board AddExpenseShares): no Apply step.
    await page.getByRole('tab', { name: 'Shares' }).click();
    for (const [member, value] of Object.entries(input.shares)) {
      await page.getByLabel(`${member}: shares`).fill(value);
    }
  }
  await saveExpense(page, input.title);
}

/** One receipt line typed by hand: a name and a price such as "12.00". */
export interface HandLine {
  name: string;
  price: string;
}

/**
 * Types an itemised receipt in the way a person does (D50): Add expense, Scan receipt, Enter the
 * items by hand, each item in its sheet on Scanned receipt, then Use these items. Ends on Add
 * expense with the description and payer set and the split on Items, not saved yet.
 */
export async function enterReceiptByHand(
  page: Page,
  title: string,
  paidBy: string,
  lines: readonly HandLine[],
): Promise<void> {
  await openTab(page, 'Expenses');
  await clickAddExpense(page);
  await page.getByRole('link', { name: 'Scan receipt' }).click();
  await page.getByRole('button', { name: 'Enter the items by hand' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Scanned receipt' })).toBeVisible();
  for (const [i, line] of lines.entries()) {
    if (i > 0) await page.getByRole('button', { name: 'Add item' }).click();
    await typeItemInSheet(page, line);
  }
  await page.getByRole('button', { name: 'Use these items' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'New expense' })).toBeVisible();
  await page.getByLabel('Description').fill(title);
  await chooseOption(page.getByLabel('Paid by', { exact: true }), paidBy);
}

/** The open new item sheet (board ScanItemsSheet): its name and total, then Save item. */
export async function typeItemInSheet(page: Page, line: HandLine): Promise<void> {
  const sheet = page.getByRole('dialog', { name: 'Item' });
  await sheet.getByLabel('Item name').fill(line.name);
  await sheet.getByRole('textbox', { name: 'Total' }).fill(line.price);
  await sheet.getByRole('button', { name: 'Save item' }).click();
}

/**
 * After `enterReceiptByHand`: back to its Scanned receipt from the Items tab of the split card, to
 * give out the items. "Use these items" ends it.
 */
export async function openSplitOf(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Open items' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Scanned receipt' })).toBeVisible();
}

/** Where items are given out: only this person gets the items tapped next. Ana is you on device a. */
export async function chooseItemsFor(page: Page, name: string): Promise<void> {
  const text = name === 'Ana' ? 'You' : name;
  const chips = page.getByRole('group', { name: 'Choosing items for' });
  const chip = chips.getByRole('button', { name: text, exact: true });
  // On before the others go off: with no one chosen the group has another name.
  if ((await chip.getAttribute('aria-pressed')) === 'false') await chip.click();
  const chosen = await chips.getByRole('button', { pressed: true }).allInnerTexts();
  for (const other of chosen.map((t) => t.split('\n').at(-1) ?? '').filter((t) => t !== text)) {
    await chips.getByRole('button', { name: other, exact: true }).click();
  }
  await expect(chips.getByRole('button', { pressed: true })).toHaveCount(1);
}

/**
 * In Assign items: "Add tax, tip or charge", one of its menu, and its amount (boards
 * ScanManualExtras, ScanManualCharges).
 */
export async function addReceiptExtra(
  page: Page,
  label: 'Tax' | 'Tip' | 'Fee or charge' | 'Discount',
  amount: string,
  keepOpen = false,
): Promise<void> {
  await page.getByRole('button', { name: 'Add tax, tip or charge' }).click();
  await page.getByRole('button', { name: label, exact: true }).click();
  // A new fee has no name yet: its amount is labelled as a service charge.
  const amountOf = label === 'Fee or charge' ? 'Service charge' : label;
  await page.getByLabel(`${amountOf} amount`).fill(amount);
  if (!keepOpen) await closeCharge(page);
}

/** Closes the charge sheet (boards ScanItemsCharge*) with its Done. */
export async function closeCharge(page: Page): Promise<void> {
  const sheet = page.getByRole('dialog', { name: 'Charge' });
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet).toBeHidden();
}

/** The split card's Items tab after Done: one row per person with their amount. */
export function whoHadWhat(page: Page): Locator {
  return page.getByRole('list', { name: 'Who had what' });
}

/**
 * The Activity row whose sentence reads `sentence`, whole although its names are in bold. A string
 * must be the whole sentence; a RegExp is matched as given. A click on the row opens its panel.
 */
export function activityEntry(page: Page, sentence: string | RegExp): Locator {
  const whole = typeof sentence === 'string' ? new RegExp(`^${escapeRegExp(sentence)}$`) : sentence;
  return page
    .getByRole('list', { name: 'Activity, newest first' })
    .locator('.activity-row')
    .filter({ has: page.locator('.activity-row__sentence').filter({ hasText: whole }) });
}

/** The link of one expense in the Expenses list (name: "Title, amount, date"). */
/**
 * Every row of the Expenses list, in page order. Each day is a list named by its day head
 * ("Mon 8 Dec 2025£ 10.00"), so the rows are the links in those lists.
 */
export function expenseRows(page: Page): Locator {
  return page
    .getByRole('list', { name: /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2} / })
    .getByRole('link');
}

/** The count line above the Expenses list: "3 expenses, £ 90.60". */
export function expenseCount(page: Page): Locator {
  return page.getByRole('status').filter({ hasText: /^\d+ expenses?, / });
}

export function expenseRow(page: Page, title: string): Locator {
  return page.getByRole('link', { name: new RegExp(`^${escapeRegExp(title)}, `) });
}

/** Parses "+£ 32.00" or "−£ 16.00" (a minus sign or a hyphen) to minor units. */
function toMinor(text: string): number {
  const match = /([+\u2212-])?£\s?(\d+)\.(\d{2})/.exec(text);
  if (match === null) throw new Error(`Not an amount: ${text}`);
  const value = Number(match[2]) * 100 + Number(match[3]);
  return match[1] === '-' || match[1] === '\u2212' ? -value : value;
}

/** Members of the test group, in the order the rows may show them. */
const MEMBERS = ['Ana', 'Ben', 'Chloe'];

/** Reads every member balance from the Balances tab, in minor units. */
export async function readBalances(page: Page): Promise<Record<string, number>> {
  const rows = page.getByRole('region', { name: 'Balances', exact: true }).getByRole('listitem');
  // What a screen reader hears: the decorative avatar's initial is left out.
  const texts = await rows.evaluateAll((items) =>
    items.map((item) => {
      const copy = item.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove());
      return copy.textContent ?? '';
    }),
  );
  const result: Record<string, number> = {};
  for (const text of texts) {
    // Text of a row: name, "(you)", state words, signed amount, with no spaces.
    const name = MEMBERS.find((m) => text.startsWith(m));
    if (name === undefined) throw new Error(`Unreadable balance row: ${text}`);
    result[name] = toMinor(text);
  }
  return result;
}

/** Opens the member screen (D46) from the member's balance row on the Balances tab. */
export async function openMember(page: Page, name: string): Promise<void> {
  await page
    .getByRole('region', { name: 'Balances', exact: true })
    .getByRole('link', { name: new RegExp(`\\b${name}\\b`) })
    .click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

/** Waits until the Balances tab shows exactly these balances (minor units). */
export async function expectBalances(page: Page, expected: Record<string, number>): Promise<void> {
  await expect.poll(() => readBalances(page), { message: 'balances' }).toEqual(expected);
}

/**
 * Suggested transfers as "Ben pays Ana £ 6.00" lines, read from the "Your transfers" card of the
 * Balances tab: "You → Ben £ 6.00" rows (with the name from "Hi, <name>") and "Others: …" lines.
 * The test groups have three members, so the card lists every transfer.
 */
export async function readTransfers(page: Page): Promise<string[]> {
  const card = page.getByRole('region', { name: 'Your transfers' });
  if ((await card.count()) === 0) return [];
  const me = ((await page.getByRole('heading', { level: 1 }).textContent()) ?? '').replace(
    /^Hi, /,
    '',
  );
  const lines: string[] = [];
  for (const row of await card.getByRole('link').all()) {
    const text = ((await row.textContent()) ?? '').replace(/£/, ' £').replace(/\s+/g, ' ').trim();
    const m = /^(?:Others: )?(.+?) → (.+?) (£\s[\d,.]+)$/.exec(text);
    if (m === null) continue;
    const from = m[1] === 'You' ? me : (m[1] ?? '');
    const to = m[2] === 'You' ? me : (m[2] ?? '');
    lines.push(`${from} pays ${to} ${m[3] ?? ''}`);
  }
  return lines;
}

/** How many transfers the Balances tab suggests. */
export async function transferCount(page: Page): Promise<number> {
  return (await readTransfers(page)).length;
}

/** Names in the "Paid by" list of Add expense: the members this device sees. */
export async function memberNames(page: Page): Promise<string[]> {
  await clickAddExpense(page);
  await page.getByLabel('Paid by', { exact: true }).click();
  const texts = await page.getByRole('listbox').getByRole('option').allTextContents();
  // The chosen one also holds its tick.
  const names = texts.map((text) => text.replace('✓', '').trim());
  await page.keyboard.press('Escape');
  // Back is a link up to where Add expense was opened from (features/navigation/up.ts).
  await page.getByRole('link', { name: 'Back', exact: true }).click();
  return names.sort();
}

/** Reads the server log of a group straight from the API (the source of truth). */
export interface ServerEvent {
  seq: number;
  type: string;
  entity_id: string;
  device_id: string;
  payload: Record<string, unknown>;
}

export async function serverLog(
  apiUrl: string,
  link: Pick<GroupLink, 'groupId' | 'token'>,
): Promise<ServerEvent[]> {
  const response = await fetch(`${apiUrl}/v1/groups/${link.groupId}/events?after=0&limit=500`, {
    headers: { Authorization: `Bearer ${link.token}` },
  });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { events: ServerEvent[] };
  return body.events;
}

/** A flat with two phones: A is Ana (creator), B is Ben. Chloe has no phone. */
export interface Flat {
  a: Device;
  b: Device;
  link: GroupLink;
}

/** Creates the group (default "Flat 12": Ana, Ben, Chloe) on device A and joins device B. */
export async function startFlat(
  newDevice: (name: string) => Promise<Device>,
  watch: Watch,
  group: { name: string; currency?: string; you: string; others: string[]; secondPhone: string } = {
    name: 'Flat 12',
    you: 'Ana',
    others: ['Ben', 'Chloe'],
    secondPhone: 'Ben',
  },
): Promise<Flat> {
  const a = await newDevice('A');
  const b = await newDevice('B');
  const { name, you, others } = group;
  const input = { group: name, you, others };
  const link = await createGroup(
    a,
    group.currency === undefined ? input : { ...input, currency: group.currency },
    watch,
  );
  await joinAs(b, link, group.secondPhone);
  return { a, b, link };
}

/**
 * Starts a sync with the app's own start trigger: a reload. The service worker serves the shell,
 * and the sync engine pushes and pulls when it starts.
 */
export async function syncByReload(page: Page): Promise<void> {
  await page.reload();
  await expect(pill(page)).toHaveText('Synced');
}

/** Opens the Balances tab from anywhere in the group. */
export async function showBalances(page: Page): Promise<void> {
  await openTab(page, 'Balances');
}

/** Today in Europe/London as `YYYY-MM-DD` (the zone of the test phones and of the group). */
export function londonToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
}

/** A date `k` days after `date` (`YYYY-MM-DD`), in UTC. */
export function addDays(date: string, k: number): string {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + k)).toISOString().slice(0, 10);
}

/** Opens Add expense, picks a currency, fills the form, and splits among everyone. The caller saves. */
export async function fillForeignExpense(
  page: Page,
  input: { title: string; amount: string; currency: string },
): Promise<void> {
  await clickAddExpense(page);
  await pickCurrency(page, input.currency);
  await page.getByLabel('Amount', { exact: true }).fill(input.amount);
  await page.getByLabel('Description').fill(input.title);
  await addEveryoneToSplit(page);
}

/** Saves the open expense form and waits for the Expenses list to show `title`. */
export async function saveExpense(page: Page, title: string): Promise<void> {
  await page.getByRole('button', { name: /^Save (expense|changes)$/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Expenses' })).toBeVisible();
  await expect(expenseRow(page, title)).toBeVisible();
}

/** Opens More, then Group data. */
export async function openExport(page: Page): Promise<void> {
  await openTab(page, 'More');
  await page.getByRole('link', { name: /^Group data/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Group data' })).toBeVisible();
}

/** Clicks a download button and returns the file name and text. */
export async function downloadFile(
  page: Page,
  button: string,
): Promise<{ name: string; text: string }> {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: button }).click(),
  ]);
  const path = await file.path();
  return { name: file.suggestedFilename(), text: await readFile(path, 'utf8') };
}

const SHEET_MONTH = new Intl.DateTimeFormat('en-GB', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const SHEET_DAY = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

/**
 * Picks a day (YYYY-MM-DD) on a form's date sheet (board AddExpenseDate): the row named `label`
 * (Date, First date, Ends) opens it.
 */
export async function pickFormDate(page: Page, day: string, label = 'Date'): Promise<void> {
  await page.getByLabel(label, { exact: true }).click();
  await pickInSheet(page, label, day);
}

/** A payment detail as the fixture names it: the kind's row on the sheet, the value, and its extras. */
export interface PaymentDetailInput {
  kind: string;
  /** For a UK bank account, the text a bank app shares: it is pasted and fills every box. */
  value: string;
  /** The nickname ("Called"). */
  called?: string;
  /** The category on "Use for". */
  useFor?: string;
}

/**
 * Adds a payment detail on an opened member (board MemberDetail): the add row, the kind on the
 * sheet, the value, Save. The member is this device's own, so no confirm step.
 */
export async function addPaymentDetail(
  page: Page,
  kind: string | PaymentDetailInput,
  value = '',
): Promise<void> {
  const input = typeof kind === 'string' ? { kind, value } : kind;
  await page.getByRole('button', { name: 'Add a payment detail' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add a payment detail' });
  await sheet.getByRole('button', { name: input.kind }).click();
  // The sheet takes the kind's name once it is picked.
  const detail = page.getByRole('dialog', { name: input.kind });
  if (input.kind === 'UK bank account')
    await pasteInto(detail.getByLabel('Sort code'), input.value);
  else await detail.getByLabel(input.kind, { exact: true }).fill(input.value);
  if (input.called !== undefined) await detail.getByLabel('Called').fill(input.called);
  if (input.useFor !== undefined) {
    await detail.getByRole('button', { name: /^Use for/ }).click();
    await page.getByRole('option', { name: input.useFor, exact: true }).click();
  }
  await detail.getByRole('button', { name: 'Save payment detail' }).click();
  await expect(page.getByText('Payment details saved.')).toBeVisible();
}

/** Pastes `text` into a box as the clipboard would: the box's paste handler reads it. */
export async function pasteInto(box: Locator, text: string): Promise<void> {
  await box.evaluate((el, value) => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    el.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, text);
}

/** Picks a day on the open date sheet titled `title` (Resume from opens one directly). */
export async function pickInSheet(page: Page, title: string, day: string): Promise<void> {
  const sheet = page.getByRole('dialog', { name: title });
  const at = new Date(`${day}T00:00:00Z`);
  const want = SHEET_MONTH.format(at);
  const month = sheet.getByRole('heading', { level: 3 });
  for (let i = 0; i < 36 && (await month.textContent()) !== want; i++) {
    const shown = Date.parse(`1 ${await month.textContent()}`);
    const nav = shown < Date.parse(`1 ${want}`) ? 'Next month' : 'Previous month';
    await sheet.getByRole('button', { name: nav }).click();
  }
  const days = sheet.getByRole('table');
  await days.getByRole('button', { name: SHEET_DAY.format(at).replace(',', '') }).click();
  await sheet.getByRole('button', { name: /^Use / }).click();
  await expect(sheet).toBeHidden();
}

/**
 * The headless browser has no push service: it hands out a subscription as a real one looks. The
 * message itself is tested in apps/worker/test/push.test.ts.
 */
export async function withPushService(page: Page): Promise<void> {
  await page.addInitScript(() => {
    // Not grantPermissions: headless-shell builds of Chrome stay at 'denied' after it.
    Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
    Notification.requestPermission = async () => 'granted';
    const subscription = {
      endpoint: `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`,
      options: {},
      toJSON() {
        const keys = { p256dh: `B${'A'.repeat(86)}`, auth: 'A'.repeat(22) };
        return { endpoint: this.endpoint, keys };
      },
      unsubscribe: async () => true,
    };
    Object.assign(PushManager.prototype, {
      getSubscription: async () => null,
      subscribe: async () => subscription,
    });
  });
  await page.reload();
}
