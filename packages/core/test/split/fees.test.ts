import type { ItemFee, ItemId, MemberId, ServiceSplit, Split } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  SplitError,
  computeShares,
  itemSplitMemberIds,
  itemSplitPreview,
  receiptFees,
  type ItemSplitInputs,
} from '../../src/index';
import { referenceReceipt } from '../projection/reference/item-split';
import { codeOfFor } from '../support/errors';
import { fcParams } from '../support/fc-config';
import { itemReceipt } from '../support/item-receipts';

/*
 * Named fees on a receipt (04 Algorithms 3.16, I26): a delivery fee, a service charge and so on,
 * each split by its own rule. A receipt from before them has one unnamed service charge, which
 * folds exactly as before.
 */

const codeOf = codeOfFor(SplitError);
const A = 'A' as MemberId;
const B = 'B' as MemberId;
const C = 'C' as MemberId;
const split = (inputs: ItemSplitInputs): Split => ({ method: 'item', inputs });
const item = (n: number) => `item-${n}` as ItemId;

/** A had 30.00, B had 10.00; the fees are `fees`. */
function order(fees: ItemFee[] | undefined, extra: Partial<ItemSplitInputs> = {}): ItemSplitInputs {
  return {
    items: [
      { item_id: item(1), price: 3000, assignees: [{ member_id: A, weight: 1 }] },
      { item_id: item(2), price: 1000, assignees: [{ member_id: B, weight: 1 }] },
    ],
    discount: 0,
    tax: 0,
    tax_included: false,
    ...(fees === undefined ? {} : { fees }),
    tip: 0,
    ...extra,
  };
}

function shares(inputs: ItemSplitInputs, memberIds: MemberId[] = [A, B, C]): [string, number][] {
  const total = itemSplitPreview(inputs).receipt.total;
  return computeShares(total, split(inputs), { memberIds }).map((s) => [s.member_id, s.amount]);
}

describe('named fees, worked examples', () => {
  it('a delivery fee split equally and a service charge in proportion', () => {
    const fees: ItemFee[] = [
      { name: 'Delivery', amount: 300, split: { mode: 'equal' } },
      { name: 'Service', amount: 400, split: { mode: 'proportional' } },
    ];
    // Delivery 1.50 each; service 3.00 and 1.00.
    expect(shares(order(fees))).toEqual([
      [A, 3000 + 150 + 300],
      [B, 1000 + 150 + 100],
    ]);
    const p = itemSplitPreview(order(fees));
    expect(p.receipt.service).toBe(700);
    expect(p.members.map((m) => m.service)).toEqual([450, 250]);
  });

  it('each fee rounds on its own: two odd equal fees give the lower ID both extra units', () => {
    const fees: ItemFee[] = [
      { amount: 101, split: { mode: 'equal' } },
      { amount: 101, split: { mode: 'equal' } },
    ];
    expect(shares(order(fees))).toEqual([
      [A, 3000 + 51 + 51],
      [B, 1000 + 50 + 50],
    ]);
  });

  it('a fee one member pays gives them a share line, with no item of their own', () => {
    const fees: ItemFee[] = [
      { name: 'Delivery', amount: 500, split: { mode: 'member', member_id: C } },
      { name: 'Service', amount: 400, split: { mode: 'proportional' } },
    ];
    expect(shares(order(fees))).toEqual([
      [A, 3300],
      [B, 1100],
      [C, 500],
    ]);
    expect(itemSplitMemberIds(order(fees))).toEqual([A, B, C]);
  });

  it('a fee payer outside the group is refused, like the service payer', () => {
    const fees: ItemFee[] = [{ amount: 500, split: { mode: 'member', member_id: C } }];
    expect(codeOf(() => shares(order(fees), [A, B]))).toBe('UNKNOWN_MEMBER');
  });

  it('reads an old service charge as one unnamed fee, and no fee when it has none', () => {
    expect(receiptFees(order(undefined, { service: 400 }))).toEqual([
      { amount: 400, split: { mode: 'proportional' } },
    ]);
    expect(
      receiptFees(order(undefined, { service: 400, service_split: { mode: 'equal' } })),
    ).toEqual([{ amount: 400, split: { mode: 'equal' } }]);
    expect(receiptFees(order(undefined))).toEqual([]);
    const fees: ItemFee[] = [{ name: 'Delivery', amount: 300, split: { mode: 'equal' } }];
    expect(receiptFees(order(fees))).toBe(fees);
  });
});

const rule: fc.Arbitrary<ServiceSplit> = fc.constantFrom<ServiceSplit>(
  { mode: 'proportional' },
  { mode: 'equal' },
  { mode: 'member', member_id: A },
);
const fee: fc.Arbitrary<ItemFee> = fc.record({
  amount: fc.integer({ min: 1, max: 100_000 }),
  split: rule,
});

/** A complete receipt over A, B and C with one to five fees. A may have no line. */
const feesReceipt = itemReceipt
  .filter((r) => !r.members.includes(A))
  .chain((r) =>
    fc.array(fee, { minLength: 1, maxLength: 5 }).map((fees) => ({
      members: [A, ...r.members],
      inputs: { ...(r.inputs as ItemSplitInputs), fees },
      total: r.total + fees.reduce((n, f) => n + f.amount, 0),
    })),
  );

describe('named fees, properties', () => {
  it('an old service charge folds like the same charge as one named fee', () => {
    fc.assert(
      fc.property(
        itemReceipt,
        fc.integer({ min: 1, max: 100_000 }),
        fc.constantFrom<ServiceSplit>({ mode: 'proportional' }, { mode: 'equal' }),
        (r, amount, how) => {
          const base = r.inputs as ItemSplitInputs;
          const old = itemSplitPreview({ ...base, service: amount, service_split: how });
          const named = itemSplitPreview({ ...base, fees: [{ amount, split: how }] });
          expect(named).toEqual(old);
        },
      ),
      fcParams(),
    );
  });

  it('shares sum to the total, and the fee parts to the fees', () => {
    fc.assert(
      fc.property(feesReceipt, (r) => {
        const got = computeShares(r.total, split(r.inputs), { memberIds: r.members });
        expect(got.reduce((n, s) => n + s.amount, 0)).toBe(r.total);
        const p = itemSplitPreview(r.inputs);
        const fees = (r.inputs.fees ?? []).reduce((n, f) => n + f.amount, 0);
        expect(p.receipt.service).toBe(fees);
        expect(p.members.reduce((n, m) => n + m.service, 0) + p.unassigned.service).toBe(fees);
      }),
      fcParams(),
    );
  });

  it('a member pays the sum of their part of each fee taken alone', () => {
    fc.assert(
      fc.property(feesReceipt, (r) => {
        const part = (fees: ItemFee[]) =>
          new Map(itemSplitPreview({ ...r.inputs, fees }).members.map((m) => [m.member_id, m]));
        const all = itemSplitPreview(r.inputs);
        for (const m of all.members) {
          const alone = (r.inputs.fees ?? []).map((f) => part([f]).get(m.member_id)?.service ?? 0);
          expect(m.service).toBe(alone.reduce((n, v) => n + v, 0));
        }
      }),
      fcParams(),
    );
  });

  it('core gives the shares of the plain reference', () => {
    fc.assert(
      fc.property(feesReceipt, (r) => {
        const ref = referenceReceipt(r.inputs);
        if (ref.open) return;
        const got = computeShares(r.total, split(r.inputs), { memberIds: r.members });
        expect(got).toEqual(ref.shares);
      }),
      fcParams(),
    );
  });
});
