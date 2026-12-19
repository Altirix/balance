import type { ExpenseCreatedPayload, Split } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  SplitError,
  computeShares,
  isOpenReceipt,
  itemShareOutcome,
  itemSplitPreview,
  openReceiptError,
  splitAmongPayers,
  validateExpenseInvariants,
  validateSplitInvariants,
} from '../../src/index';
import { shuffled } from '../support/arbitraries';
import { fcParams } from '../support/fc-config';
import {
  RECEIPT_WEIGHT_MAX,
  itemReceipt,
  partialItemReceipt,
  type ItemReceipt,
  type ReceiptInputs,
} from '../support/item-receipts';
import { expectSumsTo, sumOf } from '../support/properties';

const CATEGORY_ID = '00000001-0000-7000-8000-000000000001';

function itemSplit(inputs: ReceiptInputs): Split {
  return { method: 'item', inputs };
}

function sharesOf(r: ItemReceipt) {
  return computeShares(r.total, itemSplit(r.inputs), { memberIds: r.members });
}

/** A receipt plus a shuffle of its lines and of the assignees on each line. */
const permutedReceipt = itemReceipt.chain((r) =>
  fc
    .tuple(shuffled(r.inputs.items), ...r.inputs.items.map((it) => shuffled(it.assignees)))
    .map(([lines, ...assignees]) => {
      const byId = new Map(r.inputs.items.map((it, i) => [it.item_id, assignees[i]]));
      const items = lines.map((it) => ({ ...it, assignees: byId.get(it.item_id) ?? [] }));
      return [r, { ...r, inputs: { ...r.inputs, items } }] as const;
    }),
);

describe('item split properties', () => {
  it('shares sum to the receipt total and are never negative (P8)', () => {
    fc.assert(
      fc.property(itemReceipt, (r) => {
        const shares = sharesOf(r);
        expectSumsTo(
          shares.map((s) => s.amount),
          r.total,
        );
        for (const s of shares) {
          expect(s.amount).toBeGreaterThanOrEqual(0);
          expect(Object.is(s.amount, -0)).toBe(false);
        }
      }),
      fcParams(),
    );
  });

  it('does not depend on the order of lines or of assignees', () => {
    fc.assert(
      fc.property(permutedReceipt, ([r, p]) => {
        expect(sharesOf(p)).toEqual(sharesOf(r));
      }),
      fcParams(),
    );
  });

  it('a member with no assigned item, or only weight 0, owes 0', () => {
    fc.assert(
      fc.property(itemReceipt, (r) => {
        const carried = new Set(
          r.inputs.items.flatMap((it) =>
            it.assignees.filter((a) => a.weight > 0).map((a) => a.member_id),
          ),
        );
        for (const s of sharesOf(r).filter((x) => !carried.has(x.member_id))) {
          expect(s.amount).toBe(0);
        }
      }),
      fcParams(),
    );
  });

  it('scaling the weights of one line by a constant changes nothing', () => {
    fc.assert(
      fc.property(
        itemReceipt.chain((r) =>
          fc
            .tuple(
              fc.nat({ max: r.inputs.items.length - 1 }),
              fc.integer({ min: 2, max: RECEIPT_WEIGHT_MAX }),
            )
            .map(([line, k]) => [r, line, k] as const),
        ),
        ([r, line, k]) => {
          const items = r.inputs.items.map((it, i) =>
            i === line
              ? { ...it, assignees: it.assignees.map((a) => ({ ...a, weight: a.weight * k })) }
              : it,
          );
          expect(sharesOf({ ...r, inputs: { ...r.inputs, items } })).toEqual(sharesOf(r));
        },
      ),
      fcParams(),
    );
  });

  it('removing the assignees of any line blocks save with ITEM_UNASSIGNED (P9)', () => {
    fc.assert(
      fc.property(
        itemReceipt.chain((r) =>
          fc.nat({ max: r.inputs.items.length - 1 }).map((line) => [r, line] as const),
        ),
        ([r, line]) => {
          const items = r.inputs.items.map((it, i) => (i === line ? { ...it, assignees: [] } : it));
          let code: string | undefined;
          try {
            sharesOf({ ...r, inputs: { ...r.inputs, items } });
          } catch (error) {
            if (!(error instanceof SplitError)) throw error;
            code = error.code;
          }
          expect(code).toBe('ITEM_UNASSIGNED');
        },
      ),
      fcParams(),
    );
  });

  it('the preview of a complete receipt equals the saved shares', () => {
    fc.assert(
      fc.property(itemReceipt, (r) => {
        const p = itemSplitPreview(r.inputs, { memberIds: r.members });
        expect(p.saveError).toBeNull();
        expect(p.receipt.total).toBe(r.total);
        expect(p.unassignedItemIds).toEqual([]);
        expect(p.unassigned.total).toBe(0);
        expect(p.members.map((m) => ({ member_id: m.member_id, amount: m.total }))).toEqual(
          sharesOf(r),
        );
        for (const m of p.members) {
          expect(m.items + m.discount + m.tax + m.tip).toBe(m.total);
        }
      }),
      fcParams(),
    );
  });

  it('the preview of a partial receipt reports unassigned lines and keeps exact sums', () => {
    fc.assert(
      fc.property(partialItemReceipt, (r) => {
        const p = itemSplitPreview(r.inputs, { memberIds: r.members });
        expect(p.unassignedItemIds).toEqual(r.unassigned);
        expect(p.saveError === 'ITEM_UNASSIGNED').toBe(r.unassigned.length > 0);
        const parts = ['items', 'discount', 'tax', 'tip', 'total'] as const;
        for (const part of parts) {
          expect(sumOf([...p.members.map((m) => m[part]), p.unassigned[part]])).toBe(
            BigInt(p.receipt[part]),
          );
        }
      }),
      fcParams(),
    );
  });

  it('outputs pass the projection validators', () => {
    fc.assert(
      fc.property(
        itemReceipt.chain((r) =>
          fc.shuffledSubarray(r.members, { minLength: 1 }).map((payers) => [r, payers] as const),
        ),
        ([r, payerIds]) => {
          const context = { memberIds: r.members };
          const split = itemSplit(r.inputs);
          const shares = computeShares(r.total, split, context);
          const payers = splitAmongPayers(r.total, payerIds, context);
          const expense = {
            title: 'Receipt',
            expense_date: '2026-01-01',
            category_id: CATEGORY_ID,
            amount: r.total,
            currency: 'EUR',
            rate: '1',
            rate_source: 'manual',
            base_amount: r.total,
            payers: payers.map((p) => ({ ...p, base_amount: p.amount })),
            split,
            shares: shares.map((s) => ({ ...s, base_amount: s.amount })),
            items: [],
            preset_id: null,
            recurring_bill_id: null,
            occurrence_date: null,
            note: null,
          } as unknown as ExpenseCreatedPayload;
          expect(validateSplitInvariants(split, r.total)).toEqual([]);
          expect(validateExpenseInvariants(expense, { baseCurrency: 'EUR' })).toEqual([]);
        },
      ),
      fcParams(),
    );
  });

  it('itemShareOutcome gives what isOpenReceipt, openReceiptError, and computeShares give (M5 review, U1)', () => {
    const anyReceipt = fc.oneof(itemReceipt, partialItemReceipt);
    const delta = fc.oneof(fc.constant(0), fc.integer({ min: -5_000, max: 5_000 }));
    fc.assert(
      fc.property(anyReceipt, delta, (r, d) => {
        const total = r.total + d;
        const split = itemSplit(r.inputs);
        const memberIds = r.inputs.items.flatMap((i) => i.assignees.map((a) => a.member_id));
        const outcome = itemShareOutcome(total, r.inputs, { memberIds });
        // The outcome without the open issue, and with the message of an error.
        const seen = (() => {
          if (outcome.kind === 'open') return { kind: 'open', receiptError: outcome.receiptError };
          if (outcome.kind === 'invalid')
            return { kind: 'invalid', message: outcome.error.message };
          return outcome;
        })();
        const expected = (() => {
          if (isOpenReceipt(split)) {
            return { kind: 'open', receiptError: openReceiptError(total, r.inputs) };
          }
          try {
            return { kind: 'counted', lines: computeShares(total, split, { memberIds }) };
          } catch (error) {
            if (!(error instanceof SplitError)) throw error;
            return { kind: 'invalid', message: error.message };
          }
        })();
        expect(seen).toEqual(expected);
      }),
      fcParams(),
    );
  });
});
