import type { ItemId, MemberId, Split } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  SplitError,
  allocateByPrice,
  computeShares,
  itemAssignmentIssue,
  itemSplitPreview,
  type ItemSplitInputs,
} from '../../src/index';
import { fcParams } from '../support/fc-config';
import { itemReceipt, partialItemReceipt, type ItemReceipt } from '../support/item-receipts';
import { referenceReceipt } from '../projection/reference/item-split';
import * as legacy from './legacy-item';
import { codeOfFor } from '../support/errors';

const codeOf = codeOfFor(SplitError);

const split = (inputs: ItemSplitInputs): Split => ({ method: 'item', inputs });

/** The parts of a preview that existed before tax groups. */
function oldView(p: legacy.ItemSplitPreview | ReturnType<typeof itemSplitPreview>) {
  return {
    members: p.members,
    unassignedItemIds: p.unassignedItemIds,
    unassigned: p.unassigned,
    receipt: p.receipt,
    assignmentIssue: p.assignmentIssue,
    saveError: p.saveError,
  };
}

/**
 * A receipt with tax groups A and B: random lines get a code, some coded lines become coupons
 * (negative), each group gets part of its line sum as tax, and some untyped tax is added.
 */
const taxedReceipt: fc.Arbitrary<ItemReceipt & { inputs: ItemSplitInputs }> = itemReceipt
  .chain((r) =>
    fc
      .record({
        codes: fc.array(fc.constantFrom('A', 'B', undefined), {
          minLength: r.inputs.items.length,
          maxLength: r.inputs.items.length,
        }),
        coupons: fc.array(fc.boolean(), {
          minLength: r.inputs.items.length,
          maxLength: r.inputs.items.length,
        }),
        rateA: fc.integer({ min: 0, max: 30 }),
        rateB: fc.integer({ min: 0, max: 30 }),
        extra: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 500 })),
        drop: fc.array(fc.boolean(), {
          minLength: r.inputs.items.length,
          maxLength: r.inputs.items.length,
        }),
        open: fc.boolean(),
      })
      .map(({ codes, coupons, rateA, rateB, extra, drop, open }) => {
        const items = r.inputs.items.map((l, i) => {
          const code = codes[i];
          const price = code !== undefined && coupons[i] ? -Math.floor(l.price / 3) : l.price;
          return {
            ...l,
            price,
            ...(code === undefined ? {} : { tax_code: code }),
            assignees: open && drop[i] ? [] : l.assignees,
          };
        });
        const sumOf = (code: string) =>
          items.reduce((n, l) => n + (l.tax_code === code ? l.price : 0), 0);
        const amountOf = (code: string, rate: number) => {
          const s = sumOf(code);
          return s > 0 ? Math.floor((s * rate) / 100) : 0;
        };
        const groups = [
          { code: 'A', rate: String(rateA), amount: amountOf('A', rateA) },
          { code: 'B', rate: String(rateB), amount: amountOf('B', rateB) },
        ];
        const itemSum = items.reduce((n, l) => n + l.price, 0);
        const tax = groups[0]!.amount + groups[1]!.amount + extra;
        const discount = Math.min(r.inputs.discount, Math.max(itemSum, 0));
        const inputs: ItemSplitInputs = {
          ...r.inputs,
          items,
          discount,
          tax,
          tax_groups: groups,
        };
        const total = itemSum - discount + (r.inputs.tax_included ? 0 : tax) + r.inputs.tip;
        return { members: r.members, inputs, total };
      }),
  )
  .filter((r) => r.total > 0 && r.inputs.items.reduce((n, l) => n + l.price, 0) > 0);

describe('old receipts fold as before tax groups (04 section 3.11)', () => {
  it('a receipt without tax fields gives the same preview as the frozen copy', () => {
    fc.assert(
      fc.property(fc.oneof(itemReceipt, partialItemReceipt), (r) => {
        const inputs = r.inputs as ItemSplitInputs;
        const before = legacy.itemSplitPreview(inputs);
        expect(oldView(itemSplitPreview(inputs))).toEqual(oldView(before));
        expect(oldView(itemSplitPreview({ ...inputs, tax_groups: [] }))).toEqual(oldView(before));
        expect(itemAssignmentIssue(inputs)).toBe(legacy.itemAssignmentIssue(inputs));
      }),
      fcParams(),
    );
  });

  it('a complete old receipt gives the same shares as the frozen copy', () => {
    fc.assert(
      fc.property(itemReceipt, (r) => {
        const inputs = r.inputs as ItemSplitInputs;
        const before = legacy.itemSplitPreview(inputs).members.map((m) => ({
          member_id: m.member_id,
          amount: m.total,
        }));
        expect(computeShares(r.total, split(inputs), { memberIds: r.members })).toEqual(before);
      }),
      fcParams(),
    );
  });
});

describe('tax groups', () => {
  it('parts always sum to the receipt; lines and members carry the whole tax', () => {
    fc.assert(
      fc.property(taxedReceipt, (r) => {
        const p = itemSplitPreview(r.inputs);
        const sum = (xs: readonly number[]) => xs.reduce((n, x) => n + x, 0);
        expect(sum(p.members.map((m) => m.total)) + p.unassigned.total).toBe(p.receipt.total);
        expect(p.receipt.total).toBe(r.total);
        expect(sum(p.memberTaxes.map((m) => m.tax)) + p.unassignedTax.tax).toBe(r.inputs.tax);
        expect(sum(p.lines.map((l) => l.tax))).toBe(r.inputs.tax);
        // A group whose every line has an exact tax carries the group tax.
        const linesOf = (code: string | null) => p.lines.filter((l) => l.tax_code === code);
        const exactGroups = p.taxGroups.filter((g) => linesOf(g.code).every((l) => l.tax_exact));
        for (const g of exactGroups) expect(sum(linesOf(g.code).map((l) => l.tax))).toBe(g.tax);
        // A receipt that saves is closed; one with an assignment issue stays open.
        const ref = referenceReceipt(r.inputs);
        expect(p.saveError === null && ref.open).toBe(false);
        expect(p.saveError !== null && p.assignmentIssue !== null && !ref.open).toBe(false);
        if (p.saveError !== null) return;
        const shares = computeShares(r.total, split(r.inputs), { memberIds: r.members });
        expect(sum(shares.map((s) => s.amount))).toBe(r.total);
        for (const s of shares) expect(s.amount).toBeGreaterThanOrEqual(0);
        expect(ref.shares).toEqual(
          p.members.map((m) => ({ member_id: m.member_id, amount: m.total })),
        );
      }),
      fcParams(),
    );
  });

  it('a member with only zero-rated lines pays no tax', () => {
    const a = 'm-a' as MemberId;
    const b = 'm-b' as MemberId;
    const inputs: ItemSplitInputs = {
      items: [
        {
          item_id: 'i1' as ItemId,
          price: 1000,
          tax_code: 'A',
          assignees: [{ member_id: a, weight: 1 }],
        },
        {
          item_id: 'i2' as ItemId,
          price: 500,
          tax_code: 'Z',
          assignees: [{ member_id: b, weight: 1 }],
        },
        {
          item_id: 'i3' as ItemId,
          price: 333,
          tax_code: 'A',
          assignees: [
            { member_id: a, weight: 1 },
            { member_id: b, weight: 2 },
          ],
        },
      ],
      discount: 0,
      tax: 267,
      tax_included: false,
      tax_groups: [
        { code: 'A', rate: '20', amount: 267 },
        { code: 'Z', rate: '0', amount: 0 },
      ],
      tip: 0,
    };
    const p = itemSplitPreview(inputs);
    // Line tax: 267 over 1000 and 333 gives 200 and 67. Line i3 tax 67 by weights 1:2 gives 22, 45.
    expect(p.lines.map((l) => l.tax)).toEqual([200, 0, 67]);
    expect(p.memberTaxes.map((m) => [m.member_id, m.tax])).toEqual([
      [a, 222],
      [b, 45],
    ]);
    const onlyZ = {
      ...inputs,
      items: inputs.items.slice(0, 2),
      tax: 200,
      tax_groups: [
        { code: 'A', amount: 200 },
        { code: 'Z', amount: 0 },
      ],
    };
    expect(itemSplitPreview(onlyZ).memberTaxes.map((m) => m.tax)).toEqual([200, 0]);
  });

  it('refuses broken tax groups with typed codes', () => {
    const base: ItemSplitInputs = {
      items: [{ item_id: 'i1' as ItemId, price: 1000, tax_code: 'A', assignees: [] }],
      discount: 0,
      tax: 200,
      tax_included: false,
      tax_groups: [{ code: 'A', amount: 200 }],
      tip: 0,
    };
    expect(codeOf(() => itemSplitPreview(base))).toBeUndefined();
    expect(codeOf(() => itemSplitPreview({ ...base, tax_groups: [] }))).toBe(
      'ITEM_TAX_CODE_UNKNOWN',
    );
    expect(
      codeOf(() =>
        itemSplitPreview({
          ...base,
          tax_groups: [
            { code: 'A', amount: 100 },
            { code: 'A', amount: 100 },
          ],
        }),
      ),
    ).toBe('ITEM_TAX_GROUP_DUPLICATE');
    expect(codeOf(() => itemSplitPreview({ ...base, tax: 199 }))).toBe(
      'ITEM_TAX_GROUPS_EXCEED_TAX',
    );
    expect(
      codeOf(() =>
        itemSplitPreview({
          ...base,
          tax_groups: [
            { code: 'A', amount: 100 },
            { code: 'B', amount: 100 },
          ],
        }),
      ),
    ).toBe('ITEM_TAX_GROUP_EMPTY');
  });

  it('shares a group tax by signed line price, so a coupon line lowers the tax', () => {
    expect(allocateByPrice(200, [600, 400])).toEqual([120, 80]);
    expect(allocateByPrice(200, [1000, -500])).toEqual([400, -200]);
    expect(allocateByPrice(0, [1, -1])).toEqual([0, 0]);
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100_000 }),
        fc.array(fc.integer({ min: -5000, max: 5000 }), { minLength: 1, maxLength: 20 }),
        (total, prices) => {
          fc.pre(prices.reduce((n, p) => n + p, 0) > 0);
          const parts = allocateByPrice(total, prices);
          expect(parts.reduce((n, p) => n + p, 0)).toBe(total);
          // A free line gets nothing; any other part has the sign of its price, or is 0.
          for (const part of parts.filter((_, i) => prices[i] === 0)) expect(part).toBe(0);
          parts.forEach((part, i) => {
            const p = prices[i] as number;
            expect(p === 0 || Math.sign(part) === Math.sign(p) || part === 0).toBe(true);
          });
        },
      ),
      fcParams(),
    );
  });

  it('keeps a receipt open when a coded coupon puts a member below 0', () => {
    const a = 'm-a' as MemberId;
    const b = 'm-b' as MemberId;
    const inputs: ItemSplitInputs = {
      items: [
        {
          item_id: 'i1' as ItemId,
          price: 1000,
          tax_code: 'A',
          assignees: [{ member_id: a, weight: 1 }],
        },
        { item_id: 'i2' as ItemId, price: 100, assignees: [{ member_id: b, weight: 1 }] },
        {
          item_id: 'i3' as ItemId,
          price: -100,
          tax_code: 'A',
          assignees: [{ member_id: b, weight: 1 }],
        },
      ],
      discount: 0,
      tax: 200,
      tax_included: false,
      tax_groups: [{ code: 'A', amount: 200 }],
      tip: 0,
    };
    // B: items 0, tax -22: below 0, so the receipt is open (I21).
    expect(itemAssignmentIssue(inputs)).toBe('ITEM_SUBTOTAL_NEGATIVE');
    expect(referenceReceipt(inputs).open).toBe(true);
  });
});
