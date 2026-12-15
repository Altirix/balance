import { describe, expect, it } from 'vitest';
import {
  newItemLine,
  type ItemLineDraft,
  type ItemsDraft,
} from '../src/features/expenses/split-draft';
import {
  combineSameItems,
  combineWith,
  partsOf,
  splitAll,
  splitOff,
} from '../src/features/scan/combine';

const box = { x0: 0, y0: 0, x1: 10, y1: 10 };
const line = (name: string, price: string, more: Partial<ItemLineDraft> = {}): ItemLineDraft => ({
  ...newItemLine(name),
  price,
  ...more,
});
const itemsOf = (...lines: ItemLineDraft[]): ItemsDraft => ({
  lines,
  discount: '',
  tax: '',
  taxIncluded: false,
  tip: '',
});
const shown = (lines: readonly ItemLineDraft[]) =>
  lines.map((l) => [l.name, l.price, l.quantity ?? 1, partsOf(l).length]);

describe('lines of a reading that are the same item', () => {
  const tea = (picture: number) => line('Tea', '2.50', { position: { picture, box } });

  it('combine on name and price, in place of the first, keeping each place', () => {
    const items = itemsOf(tea(0), line('Cake', '3.00'), line(' tea ', '2.50'), tea(1));
    const out = combineSameItems(items, 'GBP');
    expect(shown(out.lines)).toEqual([
      ['Tea', '7.50', 3, 3],
      ['Cake', '3.00', 1, 1],
    ]);
    expect(out.lines[0]?.position).toEqual({ picture: 0, box });
  });

  it('leave lines alone that differ, have people, do not read or were split off', () => {
    const items = itemsOf(
      line('Tea', '2.50'),
      line('Tea', '2.60'),
      line('Tea', '2.50', { assignees: ['m1'] }),
      line('Tea', '2.50', { apart: true }),
      line('Tea', '2.50', { taxCode: 'B' }),
      line('Tea', 'x'),
      line('Tea', 'x'),
      line('', '1.00'),
      line('', '1.00'),
      line('Off', '-1.00'),
      line('Off', '-1.00'),
    );
    expect(combineSameItems(items, 'GBP').lines).toEqual(items.lines);
  });

  it('add up quantities and coupons of the places', () => {
    const items = itemsOf(
      line('Beer', '8.00', { quantity: 2, coupon: 50 }),
      line('Beer', '8.00', { coupon: 50 }),
    );
    const [beer] = combineSameItems(items, 'GBP').lines;
    expect(beer).toMatchObject({ price: '16.00', quantity: 3, coupon: 100 });
  });

  it('split one place off for good, or all of them', () => {
    const combined = combineSameItems(itemsOf(tea(0), tea(1), tea(2)), 'GBP');
    const [teas] = combined.lines as [ItemLineDraft];
    const withPeople = { ...combined, lines: [{ ...teas, assignees: ['m1'] }] };
    const second = partsOf(teas)[1] as ItemLineDraft;
    const off = splitOff(withPeople, teas.id, second.id, 'GBP');
    expect(shown(off.lines)).toEqual([
      ['Tea', '5.00', 2, 2],
      ['Tea', '2.50', 1, 1],
    ]);
    expect(off.lines.map((l) => [l.assignees, l.apart])).toEqual([
      [['m1'], undefined],
      [['m1'], true],
    ]);
    expect(combineSameItems(off, 'GBP').lines).toHaveLength(2);
    expect(splitOff(off, 'nope', second.id, 'GBP')).toEqual(off);

    const two = off.lines[0] as ItemLineDraft;
    const last = splitOff(off, two.id, (partsOf(two)[0] as ItemLineDraft).id, 'GBP');
    expect(shown(last.lines)).toEqual([
      ['Tea', '2.50', 1, 1],
      ['Tea', '2.50', 1, 1],
      ['Tea', '2.50', 1, 1],
    ]);

    const all = splitAll(withPeople, teas.id);
    expect(all.lines.map((l) => [l.price, l.apart, l.assignees])).toEqual([
      ['2.50', true, ['m1']],
      ['2.50', true, ['m1']],
      ['2.50', true, ['m1']],
    ]);
    expect(combineSameItems(all, 'GBP').lines).toHaveLength(3);
    expect(splitAll(all, 'nope')).toEqual(all);
  });

  it('join by hand a line read under another name, with the people of both', () => {
    const a = line('Tea', '2.50', { assignees: ['m1'], weights: { m1: 2 } });
    const b = line('Tae', '2.40', { assignees: ['m2'], apart: true });
    const items = itemsOf(a, line('Cake', '3.00'), b);
    const out = combineWith(items, a.id, b.id, 'GBP');
    expect(shown(out.lines)).toEqual([
      ['Tea', '4.90', 2, 2],
      ['Cake', '3.00', 1, 1],
    ]);
    expect(out.lines[0]).toMatchObject({ assignees: ['m1', 'm2'] });
    expect(out.lines[0]?.weights).toBeUndefined();
    expect(partsOf(out.lines[0] as ItemLineDraft).some((p) => p.apart)).toBe(false);
    expect(combineWith(items, a.id, a.id, 'GBP')).toBe(items);
    expect(combineWith(items, a.id, 'nope', 'GBP')).toBe(items);
  });
});
