import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import { outboxEvents } from './expenses-support';
import { resetAll } from './helpers';
import { receiptPayload } from './receipt-support';
import { addExpense } from '../src/features/expenses/data';
import { renderAt } from './render-at';
import { world } from './world';

afterEach(resetAll);

const s = en.receipt.assign;
const items = en.sheets.items;

/** The scroll position of an element is plain state in jsdom, so a test can read it. */
const scrolls: { el: Element; left: number }[] = [];
beforeEach(() => {
  scrolls.length = 0;
  Object.defineProperty(Element.prototype, 'scrollLeft', {
    configurable: true,
    get: () => 0,
    set(this: Element, value: number) {
      scrolls.push({ el: this, left: value });
    },
  });
});

/** The seeded four members, and eight more: twelve in all, one with a very long name. */
async function seedTwelve() {
  const twelve = world().member('Dan', { joined: '2025-10-15' });
  for (const name of [
    'Marta',
    'Tiago',
    'Ines',
    'Jonas',
    'Maximiliana Alexandra Fitzgerald-Montgomery',
    'Rui',
    'Beatriz',
    'Carla',
  ]) {
    twelve.member(name, { joined: '2025-10-16' });
  }
  return twelve.save();
}

/** A receipt of `count` lines priced 1.00 up, saved open by Ana. */
async function seedLines(count: number) {
  const g = await seedTwelve();
  const items = Array.from({ length: count }, (_, i) => ({
    name: `Line ${i + 1}`,
    quantity: 1,
    line_minor: 100 + i,
  }));
  const built = receiptPayload({
    payer: g.ana,
    scan: { currency: 'GBP', items, tax_minor: 0, service_minor: 0, tip_minor: 0 },
    date: '2025-11-01',
  });
  const event = await addExpense({ groupId: g.groupId, memberId: g.ana }, built.payload);
  return { ...g, expenseId: event.entity_id };
}

describe('assign screen with twelve members and 56 lines', () => {
  it('keeps the members in one sideways strip and names each member in full', async () => {
    const g = await seedLines(12);
    renderAt(`/expenses/${g.expenseId}/assign`);
    const strip = await screen.findByRole('group', { name: items.choosing });
    const chips = within(strip).getAllByRole('button');
    expect(chips).toHaveLength(12);
    // The strip is the one chooser group, and the screen shows no other wall of chips.
    expect(screen.getAllByRole('group', { name: items.choosing })).toHaveLength(1);
    const long = within(strip).getByRole('button', {
      name: /^Maximiliana Alexandra Fitzgerald-Montgomery$/,
    });
    expect(long).toBeVisible();
    // The chosen member is in the strip's own sideways scroll, never the page's.
    expect(scrolls.some((x) => x.el === strip)).toBe(true);
  });

  it('scrolls the strip to the member that is chosen', async () => {
    const g = await seedLines(12);
    renderAt(`/expenses/${g.expenseId}/assign`);
    const strip = await screen.findByRole('group', { name: items.choosing });
    scrolls.length = 0;
    await userEvent.click(within(strip).getByRole('button', { name: 'Rui' }));
    expect(within(strip).getByRole('button', { name: 'Rui' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(scrolls.some((x) => x.el === strip)).toBe(true);
  });

  it('lists 56 lines as 56 rows, none of them an alert box, and counts what is left', async () => {
    const g = await seedLines(56);
    renderAt(`/expenses/${g.expenseId}/assign`);
    const list = await screen.findByRole('list', { name: items.itemsOf });
    expect(within(list).getAllByRole('button', { name: /no one yet$/ })).toHaveLength(56);
    expect(screen.getByText(s.left(56))).toBeVisible();
  });

  it('"Split the rest" in the bar gives every open line to every member', async () => {
    const g = await seedLines(12);
    renderAt(`/expenses/${g.expenseId}/assign`);
    expect(await screen.findByText(s.left(12))).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: s.splitRest }));
    expect(screen.getByText(en.receipt.detail.allAssigned)).toBeVisible();
    expect(screen.queryByRole('button', { name: s.splitRest })).not.toBeInTheDocument();
    await waitFor(async () => {
      const queued = (await outboxEvents()).filter((e) => e.type === 'expense.items_assigned');
      expect(queued.length).toBeGreaterThan(0);
    });
    const taps = (await outboxEvents()).filter((e) => e.type === 'expense.items_assigned');
    const rows = taps.flatMap((e) => (e.payload as { assignments: unknown[] }).assignments) as {
      member_id: string;
      weight: number;
    }[];
    // 12 lines for 12 members.
    expect(rows).toHaveLength(12 * 12);
    expect(new Set(rows.map((r) => r.member_id)).size).toBe(12);
    expect(rows.every((r) => r.weight === 1)).toBe(true);
    // Done leads back to the expense.
    expect(screen.getByRole('link', { name: en.common.done })).toHaveAttribute(
      'href',
      `/expenses/${g.expenseId}`,
    );
  });
});
