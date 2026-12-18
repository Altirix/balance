import { describe, expect, it } from 'vitest';
import { MAX_RECEIPT_FEES } from '@balance/schema';
import {
  addFee,
  canAddFee,
  feeAmounts,
  removeFee,
  setFee,
  addTaxGroup,
  amountAtRate,
  cleanRate,
  dropEmptyGroups,
  extraAmount,
  rateOf,
  removeTaxLine,
  setTaxLine,
  taxBase,
  taxLines,
  tickItem,
  toAllItems,
  toSomeItems,
  untypedTax,
} from '../src/features/expenses/item-extras';
import type { ItemsDraft } from '../src/features/expenses/split-draft';

const EUR = 'EUR';

function receipt(tax = ''): ItemsDraft {
  return {
    lines: [
      { id: 'a', name: 'Bacalhau 2x', price: '12.40', assignees: [] },
      { id: 'b', name: 'Vinho verde', price: '6.90', assignees: [] },
      { id: 'c', name: 'Sardinhas', price: '18.50', assignees: [] },
    ],
    discount: '',
    tax,
    taxIncluded: false,
    tip: '',
  };
}

describe('tax lines of Assign items', () => {
  it('shows the tax with no group as one all-items line', () => {
    expect(taxLines(receipt('2.60'), EUR)).toEqual([{ code: null, amount: 260, rate: null }]);
    expect(taxLines(receipt(), EUR)).toEqual([]);
  });

  it('works out the amount of a rate on the ticked items', () => {
    const some = toSomeItems(receipt('2.60'), EUR);
    expect(some.code).toBe('T1');
    // It starts on every item, never on none; untick all but b.
    expect(taxBase(some.items, null, EUR)).toBe(0);
    const ticked = some.items.lines
      .filter((l) => l.id !== 'b')
      .reduce((items, l) => tickItem(items, some.code, l.id, false), some.items);
    expect(taxBase(ticked, 'T1', EUR)).toBe(690);
    expect(taxBase(ticked, null, EUR)).toBe(3090);
    expect(amountAtRate(690, '23')).toBe(159);
    expect(amountAtRate(690, 'x')).toBeNull();
    expect(amountAtRate(690, '101')).toBeNull();
  });

  it('keeps the total tax as the sum of every line', () => {
    const some = toSomeItems(receipt('2.60'), EUR);
    expect(untypedTax(some.items, EUR)).toBe(0);
    expect(some.items.tax).toBe('2.60');
    const set = setTaxLine(some.items, 'T1', 159, '23', EUR);
    expect(set.taxGroups).toEqual([{ code: 'T1', amount: 159, rate: '23' }]);
    expect(set.tax).toBe('1.59');
    const both = setTaxLine(set, null, 100, null, EUR);
    expect(both.tax).toBe('2.59');
    expect(taxLines(both, EUR)).toEqual([
      { code: 'T1', amount: 159, rate: '23' },
      { code: null, amount: 100, rate: null },
    ]);
  });

  it('gives an item one tax code, and All items gives the tax back to every item', () => {
    const some = toSomeItems(receipt('1.59'), EUR);
    const ticked = tickItem(some.items, 'T1', 'b', true);
    expect(ticked.lines.find((l) => l.id === 'b')?.taxCode).toBe('T1');
    const unticked = tickItem(ticked, 'T1', 'b', false);
    expect(unticked.lines.find((l) => l.id === 'b')).not.toHaveProperty('taxCode');
    const all = toAllItems(ticked, 'T1', EUR);
    expect(all.taxGroups).toEqual([]);
    expect(all.tax).toBe('1.59');
    expect(all.lines.every((l) => l.taxCode === undefined)).toBe(true);
  });

  it('removes a tax line and drops groups left empty', () => {
    const some = toSomeItems(receipt('1.59'), EUR);
    const ticked = tickItem(some.items, 'T1', 'b', true);
    const removed = removeTaxLine(ticked, 'T1', EUR);
    expect(removed.tax).toBe('');
    expect(removed.lines.every((l) => l.taxCode === undefined)).toBe(true);
    const empty = tickItem(toSomeItems(receipt(), EUR).items, 'T1', 'a', true);
    const dropped = dropEmptyGroups(empty, EUR);
    expect(dropped.taxGroups).toEqual([]);
    expect(dropped.lines.every((l) => l.taxCode === undefined)).toBe(true);
    expect(cleanRate('23,5')).toBe('23.5');
    expect(cleanRate('200')).toBeNull();
    expect(removeTaxLine(receipt('2.60'), null, EUR).tax).toBe('');
  });
});

describe('more tax lines and the rate', () => {
  it('adds an empty tax line for some items and works out a rate from an amount', () => {
    const added = addTaxGroup(receipt('2.60'));
    expect(added.code).toBe('T1');
    expect(added.items.taxGroups).toEqual([{ code: 'T1', amount: 0 }]);
    expect(untypedTax(added.items, EUR)).toBe(260);
    expect(rateOf(690, 159)).toBe('23.04');
    expect(rateOf(1000, 55)).toBe('5.5');
    expect(rateOf(0, 55)).toBeNull();
    expect(extraAmount({ ...receipt(), tip: '6' }, 'tip', EUR)).toBe(600);
    expect(extraAmount(receipt(), 'discount', EUR)).toBe(0);
  });
});

describe('fees', () => {
  it('adds an unnamed fee, drops empty ones, edits and removes by ID, up to the limit', () => {
    const first = addFee(receipt(), EUR);
    expect(first.items.fees).toEqual([
      { id: first.id, name: '', amount: '', split: { mode: 'proportional' } },
    ]);
    // An empty fee goes when another is added.
    const second = addFee(first.items, EUR);
    expect(second.items.fees?.map((f) => f.id)).toEqual([second.id]);
    const typed = setFee(second.items, second.id, { amount: '2.50', name: 'Delivery' });
    expect(feeAmounts(typed, EUR).map(({ fee, amount }) => [fee.name, amount])).toEqual([
      ['Delivery', 250],
    ]);
    expect(removeFee(typed, second.id).fees).toEqual([]);
    let full = typed;
    for (let i = 1; i < MAX_RECEIPT_FEES; i += 1) {
      const made = addFee(full, EUR);
      full = setFee(made.items, made.id, { amount: '1' });
    }
    expect(full.fees).toHaveLength(MAX_RECEIPT_FEES);
    expect(canAddFee(full, EUR)).toBe(false);
    expect(canAddFee(typed, EUR)).toBe(true);
  });
});
