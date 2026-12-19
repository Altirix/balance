import type { ItemId, MemberId, ServiceSplit, Split } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  SPLIT_SERVICE_DEFAULT,
  SplitError,
  computeShares,
  itemSplitMemberIds,
  itemSplitPreview,
  serviceSplitInput,
  serviceSplitOf,
  type ItemSplitInputs,
} from '../../src/index';
import { referenceReceipt } from '../projection/reference/item-split';
import { codeOfFor } from '../support/errors';
import { fcParams } from '../support/fc-config';
import { itemReceipt, partialItemReceipt, type ItemReceipt } from '../support/item-receipts';
import * as legacy from './legacy-item';

/*
 * The service split of a receipt (04 Algorithms 3.16, I26): in proportion (the default), in equal
 * parts between the members with an item, or all to one member. Worked examples first, then
 * properties over random receipts.
 */

const codeOf = codeOfFor(SplitError);
const A = 'A' as MemberId;
const B = 'B' as MemberId;
const C = 'C' as MemberId;
const abc = { memberIds: [A, B, C] };
const split = (inputs: ItemSplitInputs): Split => ({ method: 'item', inputs });
const item = (n: number) => `item-${n}` as ItemId;

/** The 04 Algorithms 3.16 example: A had 30.00, B had 10.00, the fee is `service`. */
function order(service: number, rule?: ServiceSplit, extra: Partial<ItemSplitInputs> = {}) {
  const inputs: ItemSplitInputs = {
    items: [
      { item_id: item(1), price: 3000, assignees: [{ member_id: A, weight: 1 }] },
      { item_id: item(2), price: 1000, assignees: [{ member_id: B, weight: 1 }] },
    ],
    discount: 0,
    tax: 0,
    tax_included: false,
    service,
    ...(rule === undefined ? {} : { service_split: rule }),
    tip: 0,
    ...extra,
  };
  return inputs;
}

function shares(inputs: ItemSplitInputs): [string, number][] {
  const total = itemSplitPreview(inputs).receipt.total;
  return computeShares(total, split(inputs), abc).map((s) => [s.member_id, s.amount]);
}

describe('service split worked examples (04 section 3.16)', () => {
  it('in proportion: 3.00 and 1.00 of a 4.00 fee', () => {
    expect(shares(order(400))).toEqual([
      [A, 3300],
      [B, 1100],
    ]);
    expect(shares(order(400, { mode: 'proportional' }))).toEqual(shares(order(400)));
  });

  it('equally: 2.00 and 2.00', () => {
    expect(shares(order(400, { mode: 'equal' }))).toEqual([
      [A, 3200],
      [B, 1200],
    ]);
  });

  it('equally with an odd fee: the extra unit goes to the lower member ID', () => {
    expect(shares(order(401, { mode: 'equal' }))).toEqual([
      [A, 3201],
      [B, 1200],
    ]);
  });

  it('equally over a shared item: each member with a weight above 0 counts once', () => {
    const inputs = order(400, { mode: 'equal' });
    const shared: ItemSplitInputs = {
      ...inputs,
      items: [
        {
          item_id: item(1),
          price: 3000,
          assignees: [
            { member_id: A, weight: 1 },
            { member_id: C, weight: 1 },
          ],
        },
        inputs.items[1]!,
      ],
    };
    // Fee 4.00 over A, B, C: 1.34 to A (lowest ID), 1.33 to B and C.
    expect(shares(shared)).toEqual([
      [A, 1634],
      [B, 1133],
      [C, 1633],
    ]);
  });

  it('equally: a member with weight 0 only has no item and pays no fee', () => {
    const inputs = order(400, { mode: 'equal' });
    const withZero: ItemSplitInputs = {
      ...inputs,
      items: [
        {
          item_id: item(1),
          price: 3000,
          assignees: [
            { member_id: A, weight: 1 },
            { member_id: C, weight: 0 },
          ],
        },
        inputs.items[1]!,
      ],
    };
    expect(shares(withZero)).toEqual([
      [A, 3200],
      [B, 1200],
      [C, 0],
    ]);
  });

  it('one person: B pays the whole fee', () => {
    expect(shares(order(400, { mode: 'member', member_id: B }))).toEqual([
      [A, 3000],
      [B, 1400],
    ]);
  });

  it('one person with no item: C gets a share line with the whole fee', () => {
    expect(shares(order(400, { mode: 'member', member_id: C }))).toEqual([
      [A, 3000],
      [B, 1000],
      [C, 400],
    ]);
  });

  it('a fee of 0 gives every rule the shares of a receipt with no fee, and no extra line', () => {
    const none = shares(order(0));
    expect(shares(order(0, { mode: 'equal' }))).toEqual(none);
    expect(shares(order(0, { mode: 'member', member_id: C }))).toEqual(none);
  });

  it('discount, tax, and tip stay in proportion under every rule', () => {
    const extra = { discount: 400, tax: 800, tip: 400 };
    const p = itemSplitPreview(order(400, { mode: 'equal' }, extra));
    expect(p.members.map((m) => [m.discount, m.tax, m.service, m.tip])).toEqual([
      [-300, 600, 200, 300],
      [-100, 200, 200, 100],
    ]);
  });

  it('refuses a fee payer outside the group with UNKNOWN_MEMBER', () => {
    const inputs = order(400, { mode: 'member', member_id: 'Z' as MemberId });
    expect(codeOf(() => computeShares(4400, split(inputs), abc))).toBe('UNKNOWN_MEMBER');
    expect(codeOf(() => itemSplitPreview(inputs, abc))).toBe('UNKNOWN_MEMBER');
  });
});

describe('service split in the preview of an open receipt', () => {
  const open = (rule: ServiceSplit): ItemSplitInputs => {
    const inputs = order(400, rule);
    return { ...inputs, items: [inputs.items[0]!, { ...inputs.items[1]!, assignees: [] }] };
  };

  it('equally: the members with items carry the fee; the open lines carry none of it', () => {
    const p = itemSplitPreview(open({ mode: 'equal' }));
    expect(p.members.map((m) => [m.member_id, m.service])).toEqual([[A, 400]]);
    expect(p.unassigned.service).toBe(0);
  });

  it('equally with nobody on a line: the whole fee stays open', () => {
    const inputs = order(400, { mode: 'equal' });
    const p = itemSplitPreview({
      ...inputs,
      items: inputs.items.map((l) => ({ ...l, assignees: [] })),
    });
    expect(p.members).toEqual([]);
    expect(p.unassigned.service).toBe(400);
  });

  it('one person: the fee payer carries the fee while lines are still open', () => {
    const p = itemSplitPreview(open({ mode: 'member', member_id: C }));
    expect(p.members.map((m) => [m.member_id, m.items, m.service])).toEqual([
      [A, 3000, 0],
      [C, 0, 400],
    ]);
    expect(p.unassigned.service).toBe(0);
  });
});

describe('service split helpers', () => {
  it('an absent rule reads as the default, in proportion', () => {
    expect(serviceSplitOf(order(400))).toEqual({ mode: 'proportional' });
    expect(SPLIT_SERVICE_DEFAULT).toEqual({ mode: 'proportional' });
  });

  it('writes the field only for a fee above 0 and a rule other than the default', () => {
    expect(serviceSplitInput(400, null)).toEqual({});
    expect(serviceSplitInput(400, { mode: 'proportional' })).toEqual({});
    expect(serviceSplitInput(0, { mode: 'equal' })).toEqual({});
    expect(serviceSplitInput(400, { mode: 'equal' })).toEqual({ service_split: { mode: 'equal' } });
    expect(serviceSplitInput(400, { mode: 'member', member_id: C })).toEqual({
      service_split: { mode: 'member', member_id: C },
    });
  });

  it('names the fee payer among the members of the split', () => {
    expect(itemSplitMemberIds(order(400, { mode: 'member', member_id: C }))).toEqual([A, B, C]);
    expect(itemSplitMemberIds(order(400, { mode: 'equal' }))).toEqual([A, B]);
  });
});

/** A complete receipt with a fee and a rule. The fee payer may have no item. */
const feeReceipt: fc.Arbitrary<ItemReceipt & { inputs: ItemSplitInputs; rule: ServiceSplit }> =
  itemReceipt.chain((r) =>
    fc
      .record({
        service: fc.oneof(
          fc.constant(0),
          fc.integer({ min: 1, max: 5000 }),
          fc.integer({ min: 1, max: 1_000_000_000 }),
        ),
        mode: fc.constantFrom('proportional', 'equal', 'member', 'absent'),
        payer: fc.constantFrom(...r.members),
      })
      .map(({ service, mode, payer }) => {
        const rule: ServiceSplit =
          mode === 'member'
            ? { mode: 'member', member_id: payer }
            : mode === 'equal'
              ? { mode: 'equal' }
              : { mode: 'proportional' };
        const inputs: ItemSplitInputs = {
          ...(r.inputs as ItemSplitInputs),
          service,
          ...(mode === 'absent' ? {} : { service_split: rule }),
        };
        return { members: r.members, inputs, total: r.total + service, rule };
      }),
  );

/** Members with a weight above 0 on some line. */
function withItems(inputs: ItemSplitInputs): Set<string> {
  return new Set(
    inputs.items.flatMap((l) => l.assignees.filter((a) => a.weight > 0).map((a) => a.member_id)),
  );
}

describe('service split properties (I26)', () => {
  it('shares sum to the total and the service parts sum to the fee', () => {
    fc.assert(
      fc.property(feeReceipt, (r) => {
        const got = computeShares(r.total, split(r.inputs), { memberIds: r.members });
        expect(got.reduce((n, s) => n + s.amount, 0)).toBe(r.total);
        const p = itemSplitPreview(r.inputs);
        expect(p.members.reduce((n, m) => n + m.service, 0)).toBe(r.inputs.service);
        expect(p.unassigned.service).toBe(0);
      }),
      fcParams(),
    );
  });

  it('equally: parts differ by at most one unit, and members without items pay none', () => {
    fc.assert(
      fc.property(
        feeReceipt.filter((r) => r.rule.mode === 'equal' && r.inputs.service_split !== undefined),
        (r) => {
          const eaters = withItems(r.inputs);
          const p = itemSplitPreview(r.inputs);
          const parts = p.members.filter((m) => eaters.has(m.member_id)).map((m) => m.service);
          expect(parts.length).toBe(eaters.size);
          expect(Math.max(...parts) - Math.min(...parts)).toBeLessThanOrEqual(1);
          for (const m of p.members.filter((x) => !eaters.has(x.member_id))) {
            expect(m.service).toBe(0);
          }
        },
      ),
      fcParams(),
    );
  });

  it('one person: that member gets the whole fee and nobody else gets any', () => {
    fc.assert(
      fc.property(
        feeReceipt.filter((r) => r.rule.mode === 'member'),
        (r) => {
          const payer = r.rule.mode === 'member' ? r.rule.member_id : '';
          const p = itemSplitPreview(r.inputs);
          for (const m of p.members) {
            expect(m.service).toBe(m.member_id === payer ? r.inputs.service : 0);
          }
          // A fee always has its payer in the preview.
          const listed = p.members.some((m) => m.member_id === payer);
          expect((r.inputs.service ?? 0) <= 0 || listed).toBe(true);
        },
      ),
      fcParams(),
    );
  });

  it('an absent rule equals the proportional rule and the frozen copy', () => {
    fc.assert(
      fc.property(fc.oneof(itemReceipt, partialItemReceipt), (r) => {
        const inputs = { ...(r.inputs as ItemSplitInputs), service: 123 };
        const absent = itemSplitPreview(inputs);
        expect(itemSplitPreview({ ...inputs, service_split: { mode: 'proportional' } })).toEqual(
          absent,
        );
        const before = legacy.itemSplitPreview(inputs);
        expect(absent.members).toEqual(before.members);
        expect(absent.unassigned).toEqual(before.unassigned);
      }),
      fcParams(),
    );
  });

  it('core gives the shares of the plain reference for every rule', () => {
    fc.assert(
      fc.property(feeReceipt, (r) => {
        const ref = referenceReceipt(r.inputs);
        if (ref.open) return;
        const got = computeShares(r.total, split(r.inputs), { memberIds: r.members });
        expect(got).toEqual(ref.shares);
      }),
      fcParams(),
    );
  });
});
