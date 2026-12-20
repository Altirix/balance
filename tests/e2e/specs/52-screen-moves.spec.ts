import type { Page } from '@playwright/test';
import { addExpense, createGroup } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import {
  glitchesOf,
  recordMoves,
  settled,
  takeMoves,
  type RecordedMove,
} from '../support/transitions.ts';

/*
 * Every move between screens, as drawn (support/transitions.ts): no part doubles up, flickers,
 * jumps, or fills in after it moved in. A pull request walks the wide window, where pages,
 * panels and tabs all move together; the release gate (TRANSITIONS_SWEEP=full) walks the phone
 * too.
 */

const FULL = process.env['TRANSITIONS_SWEEP'] === 'full';

const WIDE = { width: 1280, height: 800 };

/** Opens a tab from the header or the tab bar and waits for it to be the current one. */
async function tab(page: Page, name: string): Promise<void> {
  const link = page.getByRole('link', { name, exact: true }).first();
  await link.click();
  await expect(link).toHaveAttribute('aria-current', 'page');
  await settled(page);
}

/** Taps, then waits for the move it starts to settle, as a person would look before the next. */
async function tap(page: Page, target: ReturnType<Page['getByRole']>): Promise<void> {
  await target.click();
  await settled(page);
}

/** Goes back, then waits for the move to settle. */
async function back(page: Page): Promise<void> {
  await page.goBack();
  await settled(page);
}

/** A group with a few expenses, ready on `page`, with its moves recorded. */
async function groupWithMoves(
  page: Page,
  context: Parameters<typeof recordMoves>[0],
  size: { width: number; height: number },
): Promise<void> {
  for (const [title, amount] of [
    ['Groceries', '42.10'],
    ['Pizza night', '18.00'],
    ['Train tickets', '64.40'],
  ] as const) {
    await addExpense(page, { title, amount });
  }
  await page.setViewportSize(size);
  await recordMoves(context, page);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await takeMoves(page);
}

/**
 * Walks the moves of a group: tabs both ways, filters, periods, a detail, the start page. Returns
 * every move it recorded.
 */
async function walk(page: Page, wide: boolean): Promise<RecordedMove[]> {
  const tabs = ['Expenses', 'Activity', 'Summary', 'More', 'Balances'];
  for (const name of tabs) await tab(page, name);
  for (const name of [...tabs].reverse().slice(1)) await tab(page, name);

  await tab(page, 'Activity');
  await tap(page, page.getByRole('button', { name: 'Expenses', exact: true }));
  await tap(page, page.getByRole('button', { name: 'All', exact: true }));

  if (wide) {
    // A pick shows its changes in the side column; the list stays.
    await tap(page, page.getByRole('button', { name: /Pizza night/ }).first());
    await tap(page, page.getByRole('button', { name: /Groceries/ }).first());
  }

  await tab(page, 'Summary');
  for (const period of ['This year', 'All', 'This month']) {
    await tap(page, page.getByRole('button', { name: period, exact: true }));
  }
  await tap(page, page.getByRole('button', { name: /^\w{3} \d+ \w+, nothing$/ }).first());
  // Into the week with the spending, one of its days, and back to the periods: only the cards
  // that change go and come.
  await page.locator('.heat__week:not(.heat__week--none)').first().click();
  await settled(page);
  await tap(page, page.getByRole('button', { name: /Show its expenses$/ }).first());
  await tap(page, page.getByRole('button', { name: 'Close, back to periods' }));

  await tab(page, 'Expenses');
  await tap(page, page.getByRole('link', { name: /^Pizza night\b/ }));
  await expect(page.getByRole('heading', { level: 1, name: 'Pizza night' })).toBeVisible();
  if (wide) {
    await tap(page, page.getByRole('link', { name: /^Groceries\b/ }));
    await expect(page.getByRole('heading', { level: 1, name: 'Groceries' })).toBeVisible();
    // The detail beside the list becomes the edit form (a wider panel) and back: the list
    // takes a new width each way.
    await tap(page, page.getByRole('link', { name: 'Edit expense' }));
    await expect(page.getByLabel('Amount', { exact: true })).toBeVisible();
    await back(page);
  }
  await back(page);
  await back(page);

  await tab(page, 'Balances');
  await tap(page, page.getByRole('link', { name: 'Add expense' }).first());
  await expect(page.getByLabel('Amount', { exact: true })).toBeVisible();
  if (wide) {
    await tap(page, page.getByRole('link', { name: /Scan/ }).first());
    await back(page);
  }
  await back(page);

  // Back on a tab with no earlier screen (as after a reload) leads to the group list.
  const moves = await takeMoves(page);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await settled(page);
  await tap(page, page.getByRole('link', { name: 'Back to previous screen' }));
  await expect(page.getByRole('heading', { level: 1, name: 'Your groups' })).toBeVisible();
  await tap(page, page.getByRole('link', { name: /^Flat\b/ }).first());
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  return [...moves, ...(await takeMoves(page))];
}

test('screens move on a wide window without doubling, flicker, jumps or late content', async ({
  newDevice,
  watch,
}) => {
  const a = await newDevice('A');
  await createGroup(a, { group: 'Flat', you: 'Ana', others: ['Ben', 'Cai'] }, watch);
  await groupWithMoves(a.page, a.context, WIDE);

  const moves = await walk(a.page, true);
  expect(new Set(moves.map((m) => m.kind)), 'every kind of move was walked').toEqual(
    new Set(['forward', 'back', 'across', 'swap', 'side', 'page']),
  );
  expect(moves.flatMap(glitchesOf)).toEqual([]);
});

test('screens move on a phone without doubling, flicker, jumps or late content', async ({
  newDevice,
  watch,
  phone,
}) => {
  test.skip(!FULL, 'the release gate walks the phone too (TRANSITIONS_SWEEP=full)');
  const a = await newDevice('A');
  await createGroup(a, { group: 'Flat', you: 'Ana', others: ['Ben', 'Cai'] }, watch);
  await groupWithMoves(a.page, a.context, phone);

  const moves = await walk(a.page, false);
  expect(new Set(moves.map((m) => m.kind)), 'every kind of move was walked').toEqual(
    new Set(['forward', 'back', 'across', 'swap', 'page']),
  );
  expect(moves.flatMap(glitchesOf)).toEqual([]);
});
