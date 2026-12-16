import type { ItemId, MemberId } from '@balance/schema';
import fc from 'fast-check';
import { memberIds } from './arbitraries';

/** Largest absolute money value in minor units (section 1.3). */
const MONEY_MAX = 9_999_999_999_999;

/** Most receipt lines a generated receipt has. */
export const MAX_RECEIPT_LINES = 12;

/** Largest generated price: the item sum stays at most half the money range. */
const PRICE_MAX = Math.floor(MONEY_MAX / (2 * MAX_RECEIPT_LINES));

/** Largest generated tax or tip: the receipt total stays in the money range. */
const ADJUSTMENT_MAX = Math.floor(MONEY_MAX / 4);

/** Largest generated assignment weight, so tests can scale weights without leaving the limit. */
export const RECEIPT_WEIGHT_MAX = 1000;

/** One generated assignee: member ID and integer weight. */
export interface ReceiptAssignee {
  member_id: MemberId;
  weight: number;
}

/** One generated receipt line, shaped like the schema `ItemSplitLine`. */
export interface ReceiptLine {
  item_id: ItemId;
  price: number;
  assignees: ReceiptAssignee[];
}

/** Item split inputs, shaped like the schema `ItemSplitInputs`. */
export interface ReceiptInputs {
  items: ReceiptLine[];
  discount: number;
  tax: number;
  tax_included: boolean;
  tip: number;
}

/** A receipt, its amount (I14) and the group member IDs. Some members may have no item. */
export interface ItemReceipt {
  readonly members: MemberId[];
  readonly inputs: ReceiptInputs;
  readonly total: number;
}

const price: fc.Arbitrary<number> = fc.oneof(
  { weight: 1, arbitrary: fc.constant(0) },
  { weight: 5, arbitrary: fc.integer({ min: 1, max: 5000 }) },
  { weight: 2, arbitrary: fc.integer({ min: 0, max: PRICE_MAX }) },
);

const adjustment: fc.Arbitrary<number> = fc.oneof(
  { weight: 2, arbitrary: fc.constant(0) },
  { weight: 4, arbitrary: fc.integer({ min: 1, max: 2000 }) },
  { weight: 1, arbitrary: fc.integer({ min: 0, max: ADJUSTMENT_MAX }) },
);

const assigneeWeight: fc.Arbitrary<number> = fc.oneof(
  { weight: 6, arbitrary: fc.constant(1) },
  { weight: 1, arbitrary: fc.constant(0) },
  { weight: 3, arbitrary: fc.integer({ min: 1, max: RECEIPT_WEIGHT_MAX }) },
);

function line(ids: readonly MemberId[], index: number): fc.Arbitrary<ReceiptLine> {
  return fc
    .record({
      price,
      chosen: fc.shuffledSubarray([...ids], { minLength: 1 }),
      weights: fc.array(assigneeWeight, { minLength: ids.length, maxLength: ids.length }),
    })
    .map(({ price: p, chosen, weights }) => {
      const ws: number[] = chosen.map((_, i) => weights[i] as number);
      // At least one assignee weight above 0, so the line counts as assigned.
      if (!ws.some((w) => w > 0)) ws[0] = 1;
      return {
        item_id: `item-${index}` as ItemId,
        price: p,
        assignees: chosen.map((member_id, i) => ({ member_id, weight: ws[i] as number })),
      };
    });
}

/**
 * A valid, savable item receipt: every line assigned, item sum above 0, discount at most the
 * item sum, total above 0. The group has 1 to 10 members; up to 2 of them have no item.
 */
export const itemReceipt: fc.Arbitrary<ItemReceipt> = fc
  .tuple(memberIds(1, 10), fc.integer({ min: 0, max: 2 }))
  .chain(([rawIds, idle]) => {
    const ids = rawIds as MemberId[];
    const assignable = ids.length > idle ? ids.slice(0, ids.length - idle) : ids;
    return fc
      .integer({ min: 1, max: MAX_RECEIPT_LINES })
      .chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => line(assignable, i))))
      .map((items) =>
        items.every((it) => it.price === 0)
          ? items.map((it, i) => (i === 0 ? { ...it, price: 1 } : it))
          : items,
      )
      .chain((items) => {
        const itemSum = items.reduce((acc, it) => acc + it.price, 0);
        return fc
          .record({
            discount: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: itemSum })),
            tax: adjustment,
            tax_included: fc.boolean(),
            tip: adjustment,
          })
          .map((adj) => {
            const inputs: ReceiptInputs = { items, ...adj };
            const total = itemSum - adj.discount + (adj.tax_included ? 0 : adj.tax) + adj.tip;
            return { members: ids, inputs, total };
          });
      });
  })
  .filter((r) => r.total > 0);

/**
 * A receipt with some lines possibly unassigned (empty assignee list), as the item assignment
 * screen sees it during editing. `unassigned` lists the item IDs of those lines.
 */
export const partialItemReceipt: fc.Arbitrary<ItemReceipt & { unassigned: ItemId[] }> =
  itemReceipt.chain((r) =>
    fc
      .array(fc.boolean(), {
        minLength: r.inputs.items.length,
        maxLength: r.inputs.items.length,
      })
      .map((drop) => {
        const items = r.inputs.items.map((it, i) => (drop[i] ? { ...it, assignees: [] } : it));
        return {
          ...r,
          inputs: { ...r.inputs, items },
          unassigned: items.filter((it) => it.assignees.length === 0).map((it) => it.item_id),
        };
      }),
  );
