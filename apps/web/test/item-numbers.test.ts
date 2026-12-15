import { describe, expect, it } from 'vitest';
import {
  itemNumbers,
  withDiscount,
  withEach,
  withQuantity,
  withTotal,
} from '../src/features/expenses/item-numbers';
import type { ItemLineDraft } from '../src/features/expenses/split-draft';

const line = (patch: Partial<ItemLineDraft> = {}): ItemLineDraft => ({
  id: 'i1',
  name: 'Croissant',
  price: '8.25',
  assignees: [],
  quantity: 3,
  ...patch,
});

describe('the numbers of a receipt item', () => {
  it('reads quantity, each, total and discount from the line', () => {
    expect(itemNumbers(line(), 'GBP')).toEqual({ quantity: 3, each: 275, total: 825, discount: 0 });
    expect(itemNumbers(line({ price: '7.25', coupon: 100 }), 'GBP')).toEqual({
      quantity: 3,
      each: 275,
      total: 725,
      discount: 100,
    });
    expect(itemNumbers(line({ quantity: undefined, price: '' }), 'GBP').each).toBeNull();
  });

  it('keeps the price of one when the quantity changes, and drops a quantity of 1', () => {
    expect(withQuantity(line(), 4, 'GBP')).toEqual({ price: '11.00', quantity: 4 });
    expect(withQuantity(line(), 1, 'GBP')).toEqual({ price: '2.75', quantity: undefined });
    expect(withQuantity(line(), 0, 'GBP')).toEqual({ price: '2.75', quantity: undefined });
    expect(withQuantity(line({ price: '7.25', coupon: 100 }), 2, 'GBP').price).toBe('4.50');
  });

  it('sets the total from the price of one, or the total itself', () => {
    expect(withEach(line(), '3', 'GBP')).toEqual({ price: '9.00' });
    expect(withEach(line(), 'abc', 'GBP')).toBeNull();
    expect(withTotal(line(), '9.30', 'GBP')).toEqual({ price: '9.30' });
    expect(withTotal(line(), '', 'GBP')).toBeNull();
    // A voucher line keeps its minus sign.
    expect(withTotal(line(), '-2', 'GBP')).toEqual({ price: '-2.00' });
  });

  it('takes a discount off the list price, and never more than it', () => {
    expect(withDiscount(line(), '1.25', 'GBP')).toEqual({ price: '7.00', coupon: 125 });
    expect(withDiscount(line({ price: '7.00', coupon: 125 }), '', 'GBP')).toEqual({
      price: '8.25',
      coupon: undefined,
    });
    expect(withDiscount(line(), '9', 'GBP')).toBeNull();
  });
});
