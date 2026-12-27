import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import { resetAll } from './helpers';
import { seedReceipt } from './receipt-support';
import { renderAt } from './render-at';

/*
 * The search over a receipt's items: it goes to the item, in Assign items and from the search of
 * Expenses. What finds what is core's (packages/core/test/receipt/find.test.ts).
 */

const s = en.sheets.items.search;

/** The text of each row scrolled to, in order. */
let scrolledTo: string[] = [];
beforeEach(() => {
  scrolledTo = [];
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolledTo.push(this.textContent ?? '');
  };
});
afterEach(async () => {
  // @ts-expect-error -- jsdom has no scrollIntoView; put it back as it was.
  delete Element.prototype.scrollIntoView;
  await resetAll();
});

const LONG = [
  'SEMI SKM MLK',
  'WHLML BRD',
  'EGGS X12',
  'CHKN BRST',
  'RICE 2KG',
  'TOMS',
  'PASTA',
  'CHEDR',
  'OLIVE OIL',
  'COFFEE',
  'APPLES',
  'CHKN THGH',
  'BIN BAGS',
];

function seedLines(names: readonly string[], everyone: boolean) {
  const items = names.map((name, i) => ({ name, quantity: 1, line_minor: 100 + i }));
  return seedReceipt({
    title: 'Weekly shop',
    scan: { currency: 'GBP', items, tax_minor: 0, service_minor: 0, tip_minor: 0 },
    ...(everyone
      ? {
          assigned: (g: { ana: string }) =>
            Object.fromEntries(names.map((name) => [name, [[g.ana, 1]]])),
        }
      : {}),
  });
}

/** Types in the search of Expenses and opens the expense it finds. */
async function openFromExpenses(words: string) {
  const user = userEvent.setup();
  renderAt('/expenses');
  await user.type(await screen.findByLabelText(en.search.lists.expenses.label), words);
  // The list runs the search a moment after the last key.
  await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
  await user.click(screen.getByRole('link', { name: /^Weekly shop/ }));
}

describe('the search of a long receipt', () => {
  it('goes to the item, and on Enter to the next one, round to the first', async () => {
    const g = await seedLines(LONG, false);
    const user = userEvent.setup();
    renderAt(`/expenses/${g.expenseId}/assign`);
    const field = await screen.findByLabelText(s.label);

    await user.type(field, 'chicken');
    expect(scrolledTo.at(-1)).toContain('CHKN BRST');
    expect(screen.getByText(s.place(1, 2))).toBeVisible();

    await user.type(field, '{Enter}');
    expect(scrolledTo.at(-1)).toContain('CHKN THGH');
    await user.click(screen.getByRole('button', { name: s.next }));
    expect(scrolledTo.at(-1)).toContain('CHKN BRST');
  });

  it('says when no item matches, and keeps the whole list', async () => {
    const g = await seedLines(LONG, false);
    const user = userEvent.setup();
    renderAt(`/expenses/${g.expenseId}/assign`);
    await user.type(await screen.findByLabelText(s.label), 'salmon');
    expect(screen.getByText(s.none('salmon'))).toBeVisible();
    expect(screen.getByRole('button', { name: /^WHLML BRD, / })).toBeVisible();
  });

  it('is not on a short receipt', async () => {
    const g = await seedLines(LONG.slice(0, 12), false);
    renderAt(`/expenses/${g.expenseId}/assign`);
    await screen.findByRole('button', { name: /^WHLML BRD, / });
    expect(screen.queryByLabelText(s.label)).toBeNull();
  });
});

describe('an expense found by a receipt line', () => {
  it('opens at that line', async () => {
    await seedLines(LONG, true);
    await openFromExpenses('cheddar');
    const list = await screen.findByRole('list', { name: en.receipt.detail.itemsHeading });
    // It is open in place, and the others are not.
    expect(within(list).getByRole('button', { expanded: true })).toHaveTextContent('CHEDR');
    expect(scrolledTo.at(-1)).toContain('CHEDR');
  });

  it('opens a receipt still to assign at that line, with the search filled in', async () => {
    await seedLines(LONG, false);
    await openFromExpenses('cheddar');
    expect(await screen.findByLabelText(s.label)).toHaveValue('cheddar');
    expect(scrolledTo.at(-1)).toContain('CHEDR');
  });

  it('does not scroll when the search was for its title', async () => {
    await seedLines(LONG, true);
    await openFromExpenses('weekly');
    await screen.findByRole('list', { name: en.receipt.detail.itemsHeading });
    expect(scrolledTo.filter((text) => LONG.some((name) => text.startsWith(name)))).toEqual([]);
  });
});
