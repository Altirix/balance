import type {
  CategoryId,
  ExpenseCreatedPayload,
  ItemAssignmentChange,
  ItemId,
  MemberId,
  StoredEvent,
} from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  buildReceiptExpense,
  computeBalances,
  computeShares,
  deriveReceiptShares,
  isOpenReceipt,
  itemAssignmentIssue,
  itemSplitPreview,
  openReceiptError,
  project,
  receiptComputedTotal,
  validateExpenseInvariants,
  type ItemSplitInputs,
  type ProjectionState,
  type ReceiptDraft,
} from '../../src/index';
import { fcParams } from '../support/fc-config';
import { expectSumsTo } from '../support/properties';
import { body, flatGroup, KIND, memberPayload, uid, type LogBuilder } from '../projection/builders';
import * as ref from '../projection/reference/index';

/** Group members for generated receipts. Ana and Ben come from `flatGroup`. */
const MEMBERS = Array.from({ length: 6 }, (_, i) => uid(KIND.member, i + 1) as MemberId);
const CATEGORY = uid(KIND.entity, 9999) as CategoryId;
const LABELS = { unnamedItem: 'Item', discount: 'D', tax: 'T', service: 'S', tip: 'Tip' };

interface GenLine {
  price: number;
  assignees: { member_id: MemberId; weight: number }[];
}

const price = fc.oneof(
  { weight: 6, arbitrary: fc.integer({ min: 0, max: 60_000 }) },
  { weight: 2, arbitrary: fc.integer({ min: -3_000, max: -1 }) },
  { weight: 1, arbitrary: fc.integer({ min: 0, max: 50_000_000 }) },
);

const extra = fc.oneof(
  { weight: 2, arbitrary: fc.constant(0) },
  { weight: 4, arbitrary: fc.integer({ min: 1, max: 20_000 }) },
  { weight: 1, arbitrary: fc.integer({ min: 0, max: 90_000_000 }) },
);

const assignees = fc.subarray(MEMBERS, { minLength: 1 }).chain((ids) =>
  fc
    .array(fc.oneof(fc.constant(1), fc.integer({ min: 1, max: 9 })), {
      minLength: ids.length,
      maxLength: ids.length,
    })
    .map((ws) => ids.map((member_id, i) => ({ member_id, weight: ws[i] as number }))),
);

const genLine: fc.Arbitrary<GenLine> = fc.record({ price, assignees });

/** A receipt draft (EUR, JPY, or KWD) with every line assigned; it may break the save rules. */
const anyDraft: fc.Arbitrary<ReceiptDraft> = fc
  .record({
    currency: fc.constantFrom('EUR', 'JPY', 'KWD', 'USD'),
    lines: fc.array(genLine, { minLength: 1, maxLength: 10 }),
    discountPick: fc.nat(),
    tax: extra,
    tax_included: fc.boolean(),
    service: extra,
    tip: extra,
  })
  .map(({ currency, lines, discountPick, tax, tax_included, service, tip }) => {
    const itemSum = lines.reduce((a, l) => a + l.price, 0);
    const discount = itemSum > 0 && discountPick % 3 === 0 ? discountPick % (itemSum + 1) : 0;
    return {
      currency,
      lines: lines.map((l, i) => ({
        item_id: uid(KIND.item, i + 1) as ItemId,
        name: `Line ${i + 1}`,
        quantity: null,
        price: l.price,
        assignees: l.assignees,
      })),
      discount,
      tax,
      tax_included,
      service,
      tip,
      statedTotal: null,
    };
  });

function inputsOf(draft: ReceiptDraft): ItemSplitInputs {
  return {
    items: draft.lines.map((l) => ({
      item_id: l.item_id,
      price: l.price,
      assignees: [...l.assignees],
    })),
    discount: draft.discount,
    tax: draft.tax,
    tax_included: draft.tax_included,
    service: draft.service,
    tip: draft.tip,
  };
}

/** A savable draft: every line assigned, no member below 0, receipt rules hold. */
const savableDraft = anyDraft.filter((d) => {
  const inputs = inputsOf(d);
  return (
    itemAssignmentIssue(inputs) === null &&
    openReceiptError(receiptComputedTotal(d), inputs) === null
  );
});

/** True when |part - total * w / W| < 1, in exact integers. */
function withinOneUnit(part: number, total: number, w: number, sumW: number): boolean {
  const diff = BigInt(part) * BigInt(sumW) - BigInt(total) * BigInt(w);
  return (diff < 0n ? -diff : diff) < BigInt(sumW);
}

describe('receipt split properties', () => {
  it('shares sum to the receipt total exactly and are never negative', () => {
    fc.assert(
      fc.property(savableDraft, (draft) => {
        const total = receiptComputedTotal(draft);
        const shares = computeShares(
          total,
          { method: 'item', inputs: inputsOf(draft) },
          {
            memberIds: MEMBERS,
          },
        );
        expectSumsTo(
          shares.map((s) => s.amount),
          total,
        );
        for (const s of shares) expect(s.amount).toBeGreaterThanOrEqual(0);
      }),
      fcParams(),
    );
  });

  it('each member part of discount, tax, service, and tip is within 1 unit of its proportion', () => {
    fc.assert(
      fc.property(savableDraft, (draft) => {
        const p = itemSplitPreview(inputsOf(draft));
        const sumW = p.members.reduce((a, m) => a + m.items, 0);
        expect(sumW).toBe(p.receipt.items);
        for (const m of p.members) {
          expect(m.items).toBeGreaterThanOrEqual(0);
          for (const key of ['discount', 'tax', 'service', 'tip'] as const) {
            expect(withinOneUnit(m[key], p.receipt[key], m.items, sumW)).toBe(true);
          }
        }
        for (const key of ['discount', 'tax', 'service', 'tip', 'total'] as const) {
          expectSumsTo(
            p.members.map((m) => m[key]),
            p.receipt[key],
          );
        }
      }),
      fcParams(),
    );
  });

  it('with lines left open, member totals plus the open part still equal the receipt', () => {
    fc.assert(
      fc.property(anyDraft, fc.array(fc.boolean(), { maxLength: 10 }), (draft, drop) => {
        const inputs = inputsOf(draft);
        const partial = {
          ...inputs,
          items: inputs.items.map((l, i) => (drop[i] === true ? { ...l, assignees: [] } : l)),
        };
        const p = itemSplitPreview(partial);
        expectSumsTo([...p.members.map((m) => m.total), p.unassigned.total], p.receipt.total);
        // A line left open is an issue, and the receipt cannot be saved.
        const dropped = drop.some((d, i) => d && i < inputs.items.length);
        expect(dropped && p.assignmentIssue !== 'ITEM_UNASSIGNED').toBe(false);
        expect(dropped && p.saveError === null).toBe(false);
      }),
      fcParams(),
    );
  });

  it('refuses a receipt whose discount cancels the whole total', () => {
    const draft: ReceiptDraft = {
      currency: 'EUR',
      lines: [
        {
          item_id: uid(KIND.item, 1) as ItemId,
          name: 'Line 1',
          quantity: null,
          price: 6,
          assignees: [{ member_id: MEMBERS[0] as MemberId, weight: 1 }],
        },
      ],
      discount: 6,
      tax: 1,
      tax_included: true,
      service: 0,
      tip: 0,
      statedTotal: null,
    };
    expect(receiptComputedTotal(draft)).toBe(0);
    expect(() =>
      buildReceiptExpense(draft, {
        title: 'Receipt',
        expenseDate: '2026-01-10',
        categoryId: CATEGORY,
        payers: MEMBERS[0] as MemberId,
        baseCurrency: 'EUR',
        rate: { rate: '1', source: 'manual', rateDate: null },
        labels: LABELS,
        newItemId: () => uid(KIND.item, 2),
      }),
    ).toThrow(/RECEIPT_INVALID/);
  });

  it('the built expense is valid, converts once, and shares and bases sum exactly', () => {
    const rate = fc.constantFrom('0.5', '1.2345', '0.0031', '7');
    fc.assert(
      fc.property(savableDraft, rate, fc.boolean(), (draft, r, leaveOpen) => {
        // A discount can cancel the whole receipt. An expense of 0 is refused, so it is not a case here.
        fc.pre(receiptComputedTotal(draft) !== 0);
        const used: ReceiptDraft = leaveOpen
          ? { ...draft, lines: draft.lines.map((l, i) => (i === 0 ? { ...l, assignees: [] } : l)) }
          : draft;
        let n = 1000;
        const data = buildReceiptExpense(used, {
          title: 'Receipt',
          expenseDate: '2026-01-10',
          categoryId: CATEGORY,
          payers: MEMBERS[0] as MemberId,
          baseCurrency: 'EUR',
          rate: { rate: r, source: 'manual', rateDate: null },
          labels: LABELS,
          newItemId: () => uid(KIND.item, ++n),
        });
        expect(validateExpenseInvariants(data, { baseCurrency: 'EUR' })).toEqual([]);
        expectSumsTo(
          data.shares.map((s) => s.amount),
          data.amount,
        );
        expectSumsTo(
          data.shares.map((s) => s.base_amount),
          data.base_amount,
        );
        for (const s of data.shares) {
          expect(s.amount).toBeGreaterThanOrEqual(0);
          expect(s.base_amount).toBeGreaterThanOrEqual(0);
        }
        // An open receipt is the payer lines: it adds 0 to every balance.
        if (!isOpenReceipt(data.split)) return;
        expect(data.shares).toEqual(data.payers);
      }),
      fcParams(),
    );
  });
});

/** Six members: Ana and Ben from `flatGroup`, then four more. */
function sixMembers(): LogBuilder {
  const { log } = flatGroup();
  for (const id of MEMBERS.slice(2)) log.add(id, body('member.added', memberPayload(id.slice(-4))));
  return log;
}

const E = uid(KIND.entity, 700);

/** Open receipt payload from a draft with no member on any line, paid by the first member. */
function openReceiptPayload(draft: ReceiptDraft): ExpenseCreatedPayload {
  let n = 2000;
  return buildReceiptExpense(
    { ...draft, currency: 'EUR', lines: draft.lines.map((l) => ({ ...l, assignees: [] })) },
    {
      title: 'Receipt',
      expenseDate: '2026-01-10',
      categoryId: CATEGORY,
      payers: MEMBERS[0] as MemberId,
      baseCurrency: 'EUR',
      labels: LABELS,
      newItemId: () => uid(KIND.item, ++n),
    },
  );
}

const tapRow = (lines: number): fc.Arbitrary<ItemAssignmentChange> =>
  fc.record({
    item_id: fc
      .oneof(
        { weight: 9, arbitrary: fc.nat({ max: lines - 1 }) },
        { weight: 1, arbitrary: fc.constant(99) },
      )
      .map((i) => uid(KIND.item, i + 1) as ItemId),
    member_id: fc.constantFrom(...MEMBERS),
    weight: fc.oneof(fc.constant(0), fc.constant(1), fc.integer({ min: 1, max: 4 })),
  });

/** A receipt and taps from several phones, each tap an event of 1 to 3 unique rows. */
const scenario = anyDraft
  .filter((d) => d.lines.reduce((a, l) => a + l.price, 0) > 0)
  .filter((d) => d.discount <= d.lines.reduce((a, l) => a + l.price, 0))
  .filter((d) => receiptComputedTotal(d) > 0)
  .chain((draft) =>
    fc
      .array(
        fc.uniqueArray(tapRow(draft.lines.length), {
          minLength: 1,
          maxLength: 3,
          selector: (r) => `${r.item_id}/${r.member_id}`,
        }),
        { minLength: 1, maxLength: 12 },
      )
      .chain((taps) =>
        fc
          .tuple(
            fc.shuffledSubarray(
              taps.map((_, i) => i),
              { minLength: taps.length },
            ),
            fc.nat(),
          )
          .map(([order, seed]) => ({ draft, taps, order, seed })),
      ),
  );

/** Folds the receipt, then the taps in `order` as concurrent events (all on base version 1). */
function foldTaps(
  data: ExpenseCreatedPayload,
  taps: readonly ItemAssignmentChange[][],
  order: readonly number[],
): { state: ProjectionState; events: StoredEvent[] } {
  const log = sixMembers();
  log.add(E, body('expense.created', data));
  for (const i of order) {
    const author = MEMBERS[i % MEMBERS.length] as string;
    log.add(E, body('expense.items_assigned', { assignments: taps[i] }), {
      baseVersion: 1,
      author,
    });
  }
  return { state: log.state, events: log.events };
}

/** Weights by line and member, with no order: the meaning of the assignment. */
function weightMap(data: ExpenseCreatedPayload): Record<string, Record<string, number>> {
  if (data.split.method !== 'item') return {};
  const out: Record<string, Record<string, number>> = {};
  for (const l of data.split.inputs.items) {
    out[l.item_id] = Object.fromEntries(l.assignees.map((a) => [a.member_id, a.weight]));
  }
  return out;
}

/** Model: start from no member, then for each row in seq order set the weight (0 removes). */
function lastWriterModel(
  data: ExpenseCreatedPayload,
  taps: readonly ItemAssignmentChange[][],
  order: readonly number[],
): Record<string, Record<string, number>> {
  const model = weightMap(data);
  for (const i of order) {
    for (const row of taps[i] ?? []) {
      const lineMap = model[row.item_id];
      if (lineMap === undefined) continue;
      if (row.weight === 0) delete lineMap[row.member_id];
      else lineMap[row.member_id] = row.weight;
    }
  }
  return model;
}

function sorted<T extends { member_id: string }>(lines: readonly T[]): T[] {
  return [...lines].sort((a, b) => (a.member_id < b.member_id ? -1 : 1));
}

describe('concurrent tap-to-assign properties', () => {
  it('any seq order: the fold gives the last writer for each line and member, as the reference', () => {
    fc.assert(
      fc.property(scenario, ({ draft, taps, order }) => {
        const data = openReceiptPayload(draft);
        const { state, events } = foldTaps(data, taps, order);
        const after = state.expenses[E]?.data as ExpenseCreatedPayload;
        expect(weightMap(after)).toEqual(lastWriterModel(data, taps, order));
        expect(project(events)).toEqual(ref.project(events));
        // Shares follow from the lines alone: open receipt or computeShares.
        const derived = () => {
          if (isOpenReceipt(after.split)) return after.payers;
          if (after.split.method === 'item') return deriveReceiptShares(after, after.split);
          return after.shares;
        };
        expect(after.shares).toEqual(derived());
        expectSumsTo(
          after.shares.map((s) => s.amount),
          after.amount,
        );
        expectSumsTo([...computeBalances(state).values()], 0);
      }),
      fcParams({ numRuns: Math.max(20, Math.floor((fcParams().numRuns ?? 200) / 4)) }),
    );
  });

  it('two orders that keep the order of each line and member converge to the same state', () => {
    fc.assert(
      fc.property(scenario, ({ draft, taps, order, seed }) => {
        const data = openReceiptPayload(draft);
        // A second order: a stable sort by a random key, then keep the first order of any two taps
        // that touch the same line and member (they do not commute).
        const key = (i: number) => (i * 7919 + seed) % 101;
        const touches = (i: number) =>
          new Set((taps[i] ?? []).map((r) => `${r.item_id}/${r.member_id}`));
        const other: number[] = [];
        const left = [...order];
        while (left.length > 0) {
          // Pick the tap with the smallest key that no earlier remaining tap must precede.
          const ready = left.filter((i, pos) =>
            left.slice(0, pos).every((j) => ![...touches(i)].some((k) => touches(j).has(k))),
          );
          const next = ready.sort((a, b) => key(a) - key(b))[0] as number;
          other.push(next);
          left.splice(left.indexOf(next), 1);
        }
        const a = foldTaps(data, taps, order).state.expenses[E]?.data as ExpenseCreatedPayload;
        const b = foldTaps(data, taps, other).state.expenses[E]?.data as ExpenseCreatedPayload;
        expect(weightMap(a)).toEqual(weightMap(b));
        expect(sorted(a.shares)).toEqual(sorted(b.shares));
      }),
      fcParams({ numRuns: Math.max(20, Math.floor((fcParams().numRuns ?? 200) / 4)) }),
    );
  });
});
