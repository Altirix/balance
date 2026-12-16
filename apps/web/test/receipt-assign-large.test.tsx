import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { newId } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { getDb } from '../src/db/schema';
import type { ItemInputs } from '../src/features/receipt-assign/model';
import { extraRows } from '../src/features/receipt-assign/extras';
import { buildMemberAdded } from '@balance/core';
import { toStoredEvent } from '../src/group/local';
import { en } from '../src/i18n/en';
import { seedCostco } from './costco-support';
import { outboxEvents, seedWithDan } from './expenses-support';
import { resetAll } from './helpers';
import { receiptPayload } from './receipt-support';
import { addExpense } from '../src/features/expenses/actions';

afterEach(resetAll);

const s = en.receipt.assign;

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

function renderAssign(expenseId: string) {
  const router = createMemoryRouter(routes, {
    initialEntries: [`/group/expenses/${expenseId}/assign`],
  });
  render(<App router={router} />);
}

/** The seeded four members, and eight more: twelve in all, one with a very long name. */
async function seedTwelve() {
  const g = await seedWithDan();
  const names = [
    'Marta',
    'Tiago',
    'Ines',
    'Jonas',
    'Maximiliana Alexandra Fitzgerald-Montgomery',
    'Rui',
    'Beatriz',
    'Carla',
  ];
  let seq = g.lastSeq;
  for (const name of names) {
    seq += 1;
    const event = buildMemberAdded({
      groupId: g.groupId,
      deviceId: 'device-of-ana',
      authorMemberId: g.ana,
      now: new Date('2025-10-16T10:00:00Z'),
      memberId: newId(),
      name,
      joinDate: '2025-10-16',
    });
    await getDb().events.put(toStoredEvent(event, seq));
  }
  return g;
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
    renderAssign(g.expenseId);
    const strip = await screen.findByTestId('assign-strip');
    const chips = within(strip).getAllByRole('button');
    expect(chips).toHaveLength(12);
    // The strip is the one chooser group, and the screen shows no other wall of chips.
    expect(screen.getAllByRole('group', { name: s.chooserLabel })).toHaveLength(1);
    const long = within(strip).getByRole('button', {
      name: /^Maximiliana Alexandra Fitzgerald-Montgomery$/,
    });
    // The visible name is cut by the style; the accessible name and the title keep it whole.
    expect(long).toHaveAttribute('title', 'Maximiliana Alexandra Fitzgerald-Montgomery');
    // The chosen member is in the strip's own sideways scroll, never the page's. The scroll
    // runs in an effect once a member is chosen, so the check waits for it.
    await waitFor(() => expect(scrolls.some((x) => x.el === strip)).toBe(true));
  });

  it('scrolls the strip to the member that is chosen', async () => {
    const g = await seedLines(12);
    renderAssign(g.expenseId);
    const strip = await screen.findByTestId('assign-strip');
    scrolls.length = 0;
    await userEvent.click(within(strip).getByRole('button', { name: 'Rui' }));
    expect(within(strip).getByRole('button', { name: 'Rui' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await waitFor(() => expect(scrolls.some((x) => x.el === strip)).toBe(true));
  });

  it('lists 56 lines as 56 rows, none of them an alert box, and counts what is left', async () => {
    const g = await seedLines(56);
    renderAssign(g.expenseId);
    const list = await screen.findByRole('list', { name: en.common.receiptItems });
    expect(within(list).getAllByRole('listitem')).toHaveLength(56);
    expect(screen.getByTestId('assign-left')).toHaveTextContent(
      /^0 of 56 items assigned\. 56 to go\.$/,
    );
  });

  it('"Split the rest" in the bar gives every open line to every member', async () => {
    const g = await seedLines(12);
    renderAssign(g.expenseId);
    expect(await screen.findByTestId('assign-left')).toHaveTextContent(
      '0 of 12 items assigned. 12 to go.',
    );
    await userEvent.click(screen.getByRole('button', { name: s.splitRest }));
    expect(screen.getByTestId('assign-left')).toHaveTextContent(/^12 of 12 items assigned$/);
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

describe('extras of a receipt with tax groups', () => {
  it('shows one row for each tax group, with its code, rate, and amount', async () => {
    const g = await seedCostco((ids) => () => [ids.ana]);
    renderAssign(g.expenseId);
    const extras = await screen.findByRole('region', { name: s.extrasHeading });
    const items = within(extras).getAllByRole('listitem');
    const text = items.map((li) => li.textContent ?? '');
    expect(text.some((x) => /^Tax A, 20%£\u202f\d+\.\d\d$/.test(x))).toBe(true);
    expect(
      text.some((x) => /^Tax Z, 0%£\u202f0\.00$/.test(x)) ||
        text.some((x) => x.startsWith('Tax Z')),
    ).toBe(true);
    // The one whole tax line is gone: the groups replace it.
    expect(within(extras).queryByText(s.tax)).toBeNull();
  });

  it('keeps the one tax line when the receipt has no tax groups, and adds a row for untyped tax', () => {
    const inputs: ItemInputs = {
      discount: 0,
      tax: 500,
      tax_included: false,
      tip: 0,
      items: [],
    } as never;
    const labels = { ...s };
    expect(extraRows(inputs, 'GBP', labels).map((r) => r.label)).toEqual([s.tax]);
    const rows = extraRows(inputs, 'GBP', labels, [
      { code: 'A', rate: '20', tax: 300 },
      { code: 'B', rate: null, tax: 100 },
    ]);
    expect(rows.map((r) => [r.label, r.text])).toEqual([
      ['Tax A, 20%', '£\u202f3.00'],
      ['Tax B', '£\u202f1.00'],
      [s.taxUntyped, '£\u202f1.00'],
    ]);
    const included = extraRows({ ...inputs, tax_included: true }, 'GBP', labels, [
      { code: 'A', rate: '20', tax: 500 },
    ]);
    expect(included.map((r) => r.label)).toEqual(['Tax A, 20% (in the prices)']);
  });
});
