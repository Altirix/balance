import { MemberId, newId } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  buildExpensePayload,
  draftFromExpense,
  newExpenseDraft,
  type ExpenseDraft,
} from '../src/features/expenses/expense-draft';
import { newItemLine, type ItemsDraft } from '../src/features/expenses/split-draft';
import { savedItemList } from '../src/features/expenses/view';

const [ana, ben] = [MemberId.parse(newId()), MemberId.parse(newId())];
const ctx = { currency: 'GBP', groupMemberIds: [ana, ben] };

/** A scanned receipt of 22.00 split equally: two lines, tax and a tip, a line left half typed. */
function scannedEqual(items: Partial<ItemsDraft> = {}): ExpenseDraft {
  const draft = newExpenseDraft({ date: '2026-12-15', payerId: ana, participantIds: [ana, ben] });
  return {
    ...draft,
    amount: '22.00',
    title: 'Corner shop',
    split: {
      ...draft.split,
      items: {
        lines: [
          { ...newItemLine('Bread'), price: '3.50', assignees: [ben] },
          { ...newItemLine('Cheese'), price: '15.00' },
          { ...newItemLine(''), price: '1.00' },
          { ...newItemLine('Milk'), price: 'abc' },
        ],
        discount: '',
        tax: '2.00',
        taxIncluded: false,
        tip: '1.50',
        ...items,
      },
    },
  };
}

describe('the item list on a split that is not by items', () => {
  it('is saved with no one on the lines, and the split stays equal', () => {
    const payload = buildExpensePayload(scannedEqual(), ctx);
    expect(payload.split.method).toBe('equal');
    expect(payload.shares.map((s) => s.amount)).toEqual([1100, 1100]);
    expect(payload.items.map((i) => [i.kind, i.label, i.amount, i.assignee_ids])).toEqual([
      ['item', 'Bread', 350, []],
      ['item', 'Cheese', 1500, []],
      ['tax', 'Tax', 200, []],
      ['tip', 'Tip or service', 150, []],
    ]);
  });

  it('saves nothing when no line has a name and a price', () => {
    const draft = scannedEqual({ lines: [{ ...newItemLine(''), price: '2.00' }] });
    expect(buildExpensePayload(draft, ctx).items).toEqual([]);
  });

  it('opens again on the Items tab with the same lines, and saves the same rows', () => {
    const voucher = { ...newItemLine('Voucher'), price: '-1.00' };
    const scanned = scannedEqual({ discount: '0.50' });
    scanned.split.items.lines.push(voucher);
    const payload = buildExpensePayload(scanned, ctx);
    const draft = draftFromExpense(payload, 'GBP');
    expect(draft.split.method).toBe('equal');
    expect(draft.split.items.lines.map((l) => [l.name, l.price, l.assignees])).toEqual([
      ['Bread', '3.50', []],
      ['Cheese', '15.00', []],
      ['Voucher', '-1.00', []],
    ]);
    expect(draft.split.items).toMatchObject({ discount: '0.50', tax: '2.00', tip: '1.50' });
    const again = buildExpensePayload(draft, ctx);
    expect(again.items.filter((i) => i.kind === 'item')).toEqual(
      payload.items.filter((i) => i.kind === 'item'),
    );
    expect(again.items.map((i) => [i.kind, i.amount])).toEqual(
      payload.items.map((i) => [i.kind, i.amount]),
    );
  });

  it('keeps each fee as a row under its name, and opens them again as fees', () => {
    const fee = (name: string, amount: string) => ({
      id: newId(),
      name,
      amount,
      split: { mode: 'proportional' as const },
    });
    const draft = scannedEqual({ fees: [fee('Delivery', '2.00'), fee('', '0.80'), fee('', '')] });
    const payload = buildExpensePayload(draft, ctx);
    expect(
      payload.items.filter((i) => i.kind === 'service').map((i) => [i.label, i.amount]),
    ).toEqual([
      ['Delivery', 200],
      ['Service charge', 80],
    ]);
    const again = draftFromExpense(payload, 'GBP').split.items.fees;
    expect(again?.map((f) => [f.name, f.amount])).toEqual([
      ['Delivery', '2.00'],
      ['', '0.80'],
    ]);
  });

  it('is listed for the expense detail, apart from an item split', () => {
    const payload = buildExpensePayload(scannedEqual(), ctx);
    const list = savedItemList(payload);
    expect(list?.lines.map((l) => l.label)).toEqual(['Bread', 'Cheese']);
    expect(list?.charges.map((c) => c.kind)).toEqual(['tax', 'tip']);
    expect(savedItemList({ ...payload, items: [] })).toBeNull();
  });
});
