import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router-dom';
import { newId } from '@balance/schema';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { addExpense } from '../src/features/expenses/actions';
import { buildExpensePayload, draftFromExpense } from '../src/features/expenses/expense-draft';
import { parseAmountText } from '../src/features/expenses/money-input';
import {
  draftFromSplit,
  evaluateSplit,
  newItemLine,
  newSplitDraft,
} from '../src/features/expenses/split-draft';
import { en } from '../src/i18n/en';
import { outboxEvents, seedWithDan } from './expenses-support';
import { resetAll } from './helpers';
import { receiptPayload } from './receipt-support';

afterEach(resetAll);

const e = en.expenses;

describe('money text with a minus sign', () => {
  it('is refused by default and accepted for a receipt line', () => {
    expect(parseAmountText('-2.00', 'GBP')).toMatchObject({ ok: false, error: 'negative' });
    expect(parseAmountText('-2.00', 'GBP', { allowNegative: true })).toEqual({
      ok: true,
      amount: -200,
    });
    expect(parseAmountText('-0.00', 'GBP', { allowNegative: true })).toMatchObject({
      ok: false,
      error: 'zero',
    });
    expect(parseAmountText('-', 'GBP', { allowNegative: true })).toMatchObject({ ok: false });
    expect(parseAmountText('-1.5', 'EUR', { allowNegative: true })).toEqual({
      ok: true,
      amount: -150,
    });
    expect(parseAmountText('-5', 'JPY', { allowNegative: true })).toEqual({ ok: true, amount: -5 });
  });
});

describe('item split draft', () => {
  const ctx = (ids: string[]) => ({
    total: null,
    refund: false,
    currency: 'GBP',
    groupMemberIds: ids,
  });

  it('a negative price is a discount line for its members', () => {
    const ana = newId();
    const ben = newId();
    const split = {
      ...newSplitDraft([ana, ben]),
      method: 'item' as const,
      items: {
        lines: [
          { ...newItemLine('Pizza'), price: '12.00', assignees: [ana, ben] },
          { ...newItemLine('Coupon'), price: '-2.00', assignees: [ana] },
        ],
        discount: '',
        tax: '',
        taxIncluded: false,
        tip: '',
      },
    };
    const ev = evaluateSplit(split, ctx([ana, ben]));
    expect(ev.itemErrors.lines[split.items.lines[1]?.id as string]?.price).toBe(false);
    expect(ev.receiptTotal).toBe(1000);
    expect(ev.valid).toBe(true);
    const owes = Object.fromEntries((ev.preview?.members ?? []).map((m) => [m.member_id, m.total]));
    expect(owes[ana]).toBe(400);
    expect(owes[ben]).toBe(600);
  });

  it('weights, quantity, and service of a saved receipt stay when it is edited', async () => {
    const g = await seedWithDan();
    const built = receiptPayload({
      payer: g.ana,
      assigned: {
        Pizza: [[g.ana, 1]],
        Beer: [
          [g.ana, 2],
          [g.ben, 1],
        ],
        Salad: [[g.chloe, 1]],
        Water: [[g.ben, 1]],
      },
    });
    const event = await addExpense({ groupId: g.groupId, memberId: g.ana }, built.payload);
    expect(event.type).toBe('expense.created');
    const ids = [g.ana, g.ben, g.chloe, g.dan];
    const draft = draftFromExpense(built.payload, 'GBP');
    expect(draft.split.items.service).toBe('1.50');
    const evaluation = evaluateSplit(draft.split, ctx(ids));
    const again = evaluation.split;
    if (again?.method !== 'item') throw new Error('item split expected');
    const before = built.payload.split;
    if (before.method !== 'item') throw new Error('item split expected');
    // The same lines, weights, quantities, and service.
    expect(again.inputs.items.map((l) => [l.price, l.quantity, l.assignees])).toEqual(
      before.inputs.items.map((l) => [l.price, l.quantity, l.assignees]),
    );
    expect(again.inputs.service).toBe(150);
    expect(evaluation.receiptTotal).toBe(built.payload.amount);
    const rebuilt = buildExpensePayload(draft, { currency: 'GBP', groupMemberIds: ids });
    expect(rebuilt.amount).toBe(built.payload.amount);
    expect(rebuilt.shares).toEqual(built.payload.shares);
    expect(rebuilt.items.some((i) => i.kind === 'service' && i.amount === 150)).toBe(true);
  });

  it('draftFromSplit keeps the weights of every member', () => {
    const ana = newId();
    const ben = newId();
    const item = newId();
    const draft = draftFromSplit(
      {
        method: 'item',
        inputs: {
          items: [
            {
              item_id: item as never,
              price: 900,
              quantity: 3,
              assignees: [
                { member_id: ana as never, weight: 2 },
                { member_id: ben as never, weight: 1 },
              ],
            },
          ],
          discount: 0,
          tax: 0,
          tax_included: false,
          tip: 0,
        },
      },
      'GBP',
      { [item]: 'Beer' },
    );
    expect(draft.items.lines[0]).toMatchObject({
      weights: { [ana]: 2, [ben]: 1 },
      quantity: 3,
    });
  });
});

describe('item editor with a discount line', () => {
  it('takes a price with a minus sign and saves the discount line', async () => {
    const g = await seedWithDan();
    const router = createMemoryRouter(routes, { initialEntries: ['/group/add'] });
    render(<App router={router} />);
    await userEvent.type(await screen.findByLabelText(e.form.description), 'Pizza Place');
    await userEvent.click(screen.getByRole('button', { name: e.form.splitEditLabel }));
    await userEvent.click(screen.getByRole('tab', { name: e.methods.item }));
    for (const [name, price] of [
      ['Margherita', '12.00'],
      ['Voucher', '-2.00'],
    ] as const) {
      await userEvent.click(screen.getByRole('button', { name: e.items.add }));
      await userEvent.type(screen.getByLabelText(e.items.name), name);
      await userEvent.type(screen.getByLabelText(e.items.price), price);
      // No price error while the minus sign is there.
      expect(screen.queryByText(e.items.errorPrice)).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: e.items.done(name) }));
    }
    await userEvent.click(screen.getByRole('button', { name: 'Ana' }));
    await userEvent.click(screen.getByRole('button', { name: /^Margherita, / }));
    await userEvent.click(screen.getByRole('button', { name: /^Voucher, -£2\.00/ }));
    await userEvent.click(screen.getByRole('button', { name: e.split.apply }));
    expect(await screen.findByLabelText(e.form.amount)).toHaveValue('10.00');
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created') throw new Error('wrong type');
    expect(event.payload.amount).toBe(1000);
    expect(event.payload.shares).toEqual([{ member_id: g.ana, amount: 1000, base_amount: 1000 }]);
    expect(event.payload.items.filter((i) => i.kind === 'item').map((i) => i.amount)).toEqual([
      1200, -200,
    ]);
  });

  it('a letter in the price still shows the price message', async () => {
    await seedWithDan();
    const router = createMemoryRouter(routes, { initialEntries: ['/group/add'] });
    render(<App router={router} />);
    await userEvent.click(await screen.findByRole('button', { name: e.form.splitEditLabel }));
    await userEvent.click(screen.getByRole('tab', { name: e.methods.item }));
    await userEvent.click(screen.getByRole('button', { name: e.items.add }));
    await userEvent.type(screen.getByLabelText(e.items.name), 'Soup');
    await userEvent.type(screen.getByLabelText(e.items.price), '0');
    expect(await screen.findByText(e.items.errorPrice)).toBeVisible();
  });
});
