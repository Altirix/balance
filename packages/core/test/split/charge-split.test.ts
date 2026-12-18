import type { ItemId, MemberId, ServiceSplit, Split } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  SplitError,
  chargeSplitInput,
  computeShares,
  itemSplitMemberIds,
  itemSplitPreview,
  type ItemSplitInputs,
} from '../../src/index';
import { codeOfFor } from '../support/errors';

/*
 * The tip and the receipt discount follow a split rule like a fee (04 Algorithms 3.16, I26): in
 * proportion (the default), in equal parts between the members with an item, or all to one member.
 */

const codeOf = codeOfFor(SplitError);
const A = 'A' as MemberId;
const B = 'B' as MemberId;
const C = 'C' as MemberId;
const abc = { memberIds: [A, B, C] };
const item = (n: number) => `item-${n}` as ItemId;

/** A had 30.00 and B had 10.00, with a tip or a discount on top. */
function order(extra: Partial<ItemSplitInputs>): ItemSplitInputs {
  return {
    items: [
      { item_id: item(1), price: 3000, assignees: [{ member_id: A, weight: 1 }] },
      { item_id: item(2), price: 1000, assignees: [{ member_id: B, weight: 1 }] },
    ],
    discount: 0,
    tax: 0,
    tax_included: false,
    tip: 0,
    ...extra,
  };
}

function shares(inputs: ItemSplitInputs): [string, number][] {
  const total = itemSplitPreview(inputs).receipt.total;
  const split: Split = { method: 'item', inputs };
  return computeShares(total, split, abc).map((s) => [s.member_id, s.amount]);
}

const equal: ServiceSplit = { mode: 'equal' };
const toC: ServiceSplit = { mode: 'member', member_id: C };

describe('tip split', () => {
  it('in proportion when it says nothing: 3.00 and 1.00 of a 4.00 tip', () => {
    expect(shares(order({ tip: 400 }))).toEqual([
      [A, 3300],
      [B, 1100],
    ]);
  });

  it('equally between the members with an item: 2.00 each', () => {
    expect(shares(order({ tip: 400, tip_split: equal }))).toEqual([
      [A, 3200],
      [B, 1200],
    ]);
  });

  it('all to one member, who gets a share line with no items', () => {
    const inputs = order({ tip: 400, tip_split: toC });
    expect(shares(inputs)).toEqual([
      [A, 3000],
      [B, 1000],
      [C, 400],
    ]);
    expect(itemSplitMemberIds(inputs)).toContain(C);
  });

  it('refuses a payer who is not in the group', () => {
    const inputs = order({ tip: 400, tip_split: { mode: 'member', member_id: 'Z' as MemberId } });
    expect(codeOf(() => shares(inputs))).toBe('UNKNOWN_MEMBER');
  });
});

describe('discount split', () => {
  it('in proportion when it says nothing: 3.00 and 1.00 off of a 4.00 discount', () => {
    expect(shares(order({ discount: 400 }))).toEqual([
      [A, 2700],
      [B, 900],
    ]);
  });

  it('equally between the members with an item: 2.00 off each', () => {
    expect(shares(order({ discount: 400, discount_split: equal }))).toEqual([
      [A, 2800],
      [B, 800],
    ]);
  });

  it('all to one member with items: their part only', () => {
    expect(
      shares(order({ discount: 400, discount_split: { mode: 'member', member_id: B } })),
    ).toEqual([
      [A, 3000],
      [B, 600],
    ]);
  });
});

describe('chargeSplitInput', () => {
  it('writes a rule only for an amount and a rule other than the default', () => {
    expect(chargeSplitInput('tip', 0, equal)).toEqual({});
    expect(chargeSplitInput('tip', 400, { mode: 'proportional' })).toEqual({});
    expect(chargeSplitInput('tip', 400, null)).toEqual({});
    expect(chargeSplitInput('tip', 400, equal)).toEqual({ tip_split: equal });
    expect(chargeSplitInput('discount', 400, toC)).toEqual({ discount_split: toC });
  });
});
