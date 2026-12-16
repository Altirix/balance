import { expect, type Locator, type Page } from '@playwright/test';
import type { Device, Watch } from './fixtures.ts';

/** Escape text for use inside a RegExp. */
export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The sync pill (`role=status`, named "Sync status"). */
export function pill(page: Page): Locator {
  return page.getByRole('status', { name: 'Sync status' });
}

/** Opens one of the five bottom tabs. */
export async function openTab(
  page: Page,
  tab: 'Balances' | 'Expenses' | 'Activity' | 'Summaries' | 'More',
): Promise<void> {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: tab }).click();
  await expect(page.getByRole('heading', { level: 1, name: tab })).toBeVisible();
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

/** Device creates a group on the Create group form and returns the link from the share step. */
export async function createGroup(
  device: Device,
  watch: Watch,
  input: { group: string; you: string; others: string[] },
): Promise<GroupLink> {
  const { page } = device;
  await page.goto('/');
  await page.getByRole('link', { name: 'Create group' }).click();
  await page.getByLabel('Group name').fill(input.group);
  await page.getByLabel('Your name').fill(input.you);
  // Enter in the last member field adds the next one (docs/05 flow a).
  for (const [index, name] of input.others.entries()) {
    const field = page.getByLabel(`Member ${index + 1}`);
    await field.fill(name);
    if (index < input.others.length - 1) await field.press('Enter');
  }
  await page.getByRole('button', { name: 'Create group' }).click();
  await expect(page.getByRole('heading', { name: 'Group created' })).toBeVisible();

  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.getByText('Link copied.')).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  const shown = await page.getByLabel('Group link').inputValue();
  expect(copied).toBe(shown);
  const link = parseLink(shown);
  watch.secrets.add(link.token);

  await page.getByRole('button', { name: 'Continue to group' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Balances' })).toBeVisible();
  return link;
}

/** Device opens the link and picks `member` on "Who are you?". */
export async function joinAs(device: Device, link: GroupLink, member: string): Promise<void> {
  const { page } = device;
  await page.goto(link.url);
  await expect(page.getByRole('heading', { name: 'Who are you?' })).toBeVisible();
  await page
    .getByRole('button', { name: new RegExp(`^${escapeRegExp(member)}, member since`) })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Balances' })).toBeVisible();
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
  await expect(page.getByRole('heading', { level: 1, name: 'Balances' })).toBeVisible();
}

export interface ExpenseInput {
  title: string;
  amount: string;
  /** Member name in the "Paid by" list. Leave out to keep the default (this device's member). */
  paidBy?: string;
  /** Percent split by member name. Leave out for the default equal split. */
  percent?: Record<string, string>;
}

/** Taps the add button of the current screen (empty states say "Add the first expense"). */
async function clickAddExpense(page: Page): Promise<void> {
  await page
    .getByRole('link', { name: /^Add (the first )?expense$/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Add expense' })).toBeVisible();
}

/** Opens Add expense, fills the form, saves, and waits for the Expenses list. */
export async function addExpense(page: Page, input: ExpenseInput): Promise<void> {
  await clickAddExpense(page);
  await page.getByLabel('Amount', { exact: true }).fill(input.amount);
  await page.getByLabel('Description').fill(input.title);
  if (input.paidBy !== undefined)
    await page.getByLabel('Paid by').selectOption({ label: input.paidBy });
  if (input.percent !== undefined) {
    await page.getByRole('button', { name: 'Edit split' }).click();
    await page.getByRole('tab', { name: 'Percent' }).click();
    for (const [member, value] of Object.entries(input.percent)) {
      await page.getByLabel(`${member}: percent`).fill(value);
    }
    await page.getByRole('button', { name: 'Apply split' }).click();
  }
  await page.getByRole('button', { name: 'Save expense' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Expenses' })).toBeVisible();
  await expect(expenseRow(page, input.title)).toBeVisible();
}

/** The link of one expense in the Expenses list (name: "Title, amount, date"). */
export function expenseRow(page: Page, title: string): Locator {
  return page.getByRole('link', { name: new RegExp(`^${escapeRegExp(title)}, `) });
}

/** Parses "+£32.00" or "-£16.00" to minor units. */
export function toMinor(text: string): number {
  const match = /([+-])?£(\d+)\.(\d{2})/.exec(text);
  if (match === null) throw new Error(`Not an amount: ${text}`);
  const value = Number(match[2]) * 100 + Number(match[3]);
  return match[1] === '-' ? -value : value;
}

/** Members of the test group, in the order the rows may show them. */
const MEMBERS = ['Ana', 'Ben', 'Chloe'];

/** Reads every member balance from the Balances tab, in minor units. */
export async function readBalances(page: Page): Promise<Record<string, number>> {
  const rows = page.getByRole('region', { name: 'Balances in GBP' }).getByRole('listitem');
  const texts = await rows.allTextContents();
  const result: Record<string, number> = {};
  for (const text of texts) {
    // Text of a row: avatar letter, name, "(you)", state words, signed amount, with no spaces.
    const name = MEMBERS.find((m) => text.slice(1).startsWith(m));
    if (name === undefined) throw new Error(`Unreadable balance row: ${text}`);
    result[name] = toMinor(text);
  }
  return result;
}

/** Waits until the Balances tab shows exactly these balances (minor units). */
export async function expectBalances(page: Page, expected: Record<string, number>): Promise<void> {
  await expect.poll(() => readBalances(page), { message: 'balances' }).toEqual(expected);
}

/** Suggested transfers as "Ben pays Ana £6.00" lines. */
export async function readTransfers(page: Page): Promise<string[]> {
  const list = page.getByRole('region', { name: /^Suggested transfers/ }).getByRole('listitem');
  return (await list.allTextContents()).map((t) =>
    t.replace(/£/, ' £').replace(/\s+/g, ' ').trim(),
  );
}

/** The heading count in "Suggested transfers (n)". */
export async function transferCount(page: Page): Promise<number> {
  const heading = page.getByRole('heading', { name: /^Suggested transfers \(\d+\)$/ });
  const text = (await heading.textContent()) ?? '';
  return Number(/\((\d+)\)/.exec(text)?.[1] ?? Number.NaN);
}

/** Names in the "Paid by" list of Add expense: the members this device sees. */
export async function memberNames(page: Page): Promise<string[]> {
  await clickAddExpense(page);
  const names = await page.getByLabel('Paid by').locator('option').allTextContents();
  await page.getByRole('button', { name: 'Back' }).click();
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

/** Creates "Flat 12" on device A and joins device B as Ben. */
export async function startFlat(
  newDevice: (name: string) => Promise<Device>,
  watch: Watch,
): Promise<Flat> {
  const a = await newDevice('A');
  const b = await newDevice('B');
  const link = await createGroup(a, watch, {
    group: 'Flat 12',
    you: 'Ana',
    others: ['Ben', 'Chloe'],
  });
  await joinAs(b, link, 'Ben');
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
