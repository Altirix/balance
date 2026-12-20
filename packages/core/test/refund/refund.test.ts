import fc from 'fast-check';
import { categoryById } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  allocate,
  budgetIdFor,
  budgetReport,
  categoryParentId,
  computeBalances,
  planRefund,
  project,
  refundOriginal,
  refundStatus,
  rollbackBlockReason,
  summarize,
  type ProjectionState,
} from '../../src/index';
import { validateStateInvariants } from '../support/state-invariants';
import {
  body,
  clientEvent,
  expensePayload,
  flatGroup,
  KIND,
  memberPayload,
  rollbackBody,
  uid,
  type LogBuilder,
} from '../projection/builders';
import * as ref from '../projection/reference/index';
import { codeOf } from '../support/errors';

/*
 * Refunds linked to the expense they give money back for (I29, D39, 04 Algorithms 2.7). A refund
 * is a new expense: the original never changes. The refund reverses the original's shares and
 * paid amounts in proportion, with `allocate`, and a refund of all that is left brings every
 * balance back. Both folds keep the link rules: the total cap, the cap for each member's share, no
 * refund of a refund, a live original, and an original with live refunds that stays.
 */

const CLEO = uid(KIND.member, 3);
const DINNER = uid(KIND.entity, 801);
const FREE = uid(KIND.entity, 802);
let next = 900;
const fresh = () => uid(KIND.entity, (next += 1));

/** Ana paid 60.00 and Ben 40.00 for a dinner of 100.00, split equally by Ana, Ben, and Cleo. */
function dinnerGroup(amount = 10_000): { log: LogBuilder; ana: string; ben: string } {
  const { log, ana, ben } = flatGroup();
  log.add(CLEO, body('member.added', memberPayload('Cleo')), { author: ana });
  const ids = [ana, ben, CLEO];
  const parts = allocate(amount, ids, [1, 1, 1]);
  const paid = allocate(amount, [ana, ben], [6, 4]);
  const payload = expensePayload(
    amount,
    ana,
    ids.map((id, i) => [id, parts[i] as number]),
    {
      payers: [
        { member_id: ana, amount: paid[0], base_amount: paid[0] },
        { member_id: ben, amount: paid[1], base_amount: paid[1] },
      ],
    },
  );
  log.add(DINNER, body('expense.created', payload));
  return { log, ana, ben };
}

/** Adds a refund of `original` planned by core. Returns its ID. */
function refund(log: LogBuilder, original: string, amount: number, date = '2026-01-15'): string {
  const id = fresh();
  log.add(
    id,
    body('expense.created', planRefund(log.state, original, { amount, date, note: null })),
  );
  return id;
}

/** The code each fold gives for one more event, which must be the same. */
function refusal(
  log: LogBuilder,
  entityId: string,
  b: ReturnType<typeof body>,
): string | undefined {
  const stored = log.stamp(clientEvent(log.state, entityId, b));
  const mine = codeOf(() => project([...log.events, stored]));
  expect(codeOf(() => ref.project([...log.events, stored]))).toBe(mine);
  return mine;
}

function zeroBalances(state: ProjectionState): boolean {
  return [...computeBalances(state).values()].every((v) => v === 0);
}

const lines = (state: ProjectionState, id: string, kind: 'shares' | 'payers') =>
  (state.expenses[id]?.data[kind] ?? []).map((l) => [l.member_id, l.amount]);

function sameFolds(log: LogBuilder): void {
  expect(project(log.events)).toEqual(ref.project(log.events));
  expect(validateStateInvariants(log.state)).toEqual([]);
}

describe('planRefund', () => {
  it('reverses the shares and paid amounts in proportion, with the rounding rule', () => {
    const { log, ana, ben } = dinnerGroup();
    const before = log.state.expenses[DINNER];
    const r = refund(log, DINNER, 2_000);
    // 20.00 of 100.00 with shares 33.34, 33.33, 33.33: 6.67, 6.67, 6.66 (largest remainder,
    // the tie to the lower member ID). Paid 60.00 and 40.00: 12.00 and 8.00.
    expect(lines(log.state, r, 'shares')).toEqual([
      [ana, -667],
      [ben, -667],
      [CLEO, -666],
    ]);
    expect(lines(log.state, r, 'payers')).toEqual([
      [ana, -1_200],
      [ben, -800],
    ]);
    const data = log.state.expenses[r]?.data;
    expect(data?.refund_of).toBe(DINNER);
    expect(data?.split).toEqual({
      method: 'exact',
      inputs: {
        participants: data?.shares.map((s) => ({ member_id: s.member_id, amount: s.amount })),
      },
    });
    expect([data?.title, data?.category_id, data?.expense_date]).toEqual([
      before?.data.title,
      before?.data.category_id,
      '2026-01-15',
    ]);
    // The original is untouched.
    expect(log.state.expenses[DINNER]).toBe(before);
    sameFolds(log);
  });

  it('brings every balance back with a full refund, also after partial ones', () => {
    const { log } = dinnerGroup(10_001);
    refund(log, DINNER, 1);
    refund(log, DINNER, 3_333);
    refund(log, DINNER, 2);
    expect(zeroBalances(log.state)).toBe(false);
    const status = refundStatus(log.state, DINNER);
    expect(status?.kind).toBe('partial');
    refund(log, DINNER, status?.remaining ?? 0);
    expect(refundStatus(log.state, DINNER)).toMatchObject({ kind: 'full', remaining: 0 });
    expect(zeroBalances(log.state)).toBe(true);
    sameFolds(log);
  });

  it('sums exactly and never gives a member back more than the share, for any sequence', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 3, max: 50_000 }),
        fc.array(fc.integer({ min: 1, max: 1_000_000 }), { minLength: 1, maxLength: 6 }),
        (amount, cuts) => {
          const { log } = dinnerGroup(amount);
          for (const cut of cuts) {
            const left = refundStatus(log.state, DINNER)?.remaining ?? 0;
            if (left === 0) break;
            const id = refund(log, DINNER, 1 + (cut % left));
            const data = log.state.expenses[id]?.data;
            const sum = (xs: readonly { amount: number }[] = []) =>
              xs.reduce((a, l) => a + l.amount, 0);
            expect(sum(data?.shares)).toBe(data?.amount);
            expect(sum(data?.payers)).toBe(data?.amount);
          }
          const left = refundStatus(log.state, DINNER)?.remaining ?? 0;
          if (left > 0) refund(log, DINNER, left);
          expect(zeroBalances(log.state)).toBe(true);
          expect(validateStateInvariants(log.state)).toEqual([]);
        },
      ),
      { numRuns: 60 },
    );
  });

  it('pays the money back to the receivers given', () => {
    const { log, ben } = dinnerGroup();
    const payload = planRefund(log.state, DINNER, {
      amount: 3_000,
      date: '2026-01-15',
      note: 'Voucher',
      receivers: [{ member_id: CLEO, amount: 3_000 }],
    });
    expect(payload.payers).toEqual([{ member_id: CLEO, amount: -3_000, base_amount: -3_000 }]);
    expect(payload.note).toBe('Voucher');
    expect(() =>
      planRefund(log.state, DINNER, {
        amount: 3_000,
        date: '2026-01-15',
        note: null,
        receivers: [{ member_id: ben, amount: 2_000 }],
      }),
    ).toThrow(/RECEIVERS_INVALID/);
  });

  it('drops receivers of 0, and refuses no receiver or a negative one even when the sum fits', () => {
    const { log, ana, ben } = dinnerGroup();
    const plan = (receivers: { member_id: string; amount: number }[]) => () =>
      planRefund(log.state, DINNER, { amount: 3_000, date: '2026-01-15', note: null, receivers });
    expect(
      plan([
        { member_id: ana, amount: 0 },
        { member_id: CLEO, amount: 3_000 },
      ])().payers.map((p) => [p.member_id, p.amount]),
    ).toEqual([[CLEO, -3_000]]);
    expect(plan([])).toThrow(/RECEIVERS_INVALID/);
    expect(plan([{ member_id: ana, amount: 0 }])).toThrow(/RECEIVERS_INVALID/);
    expect(
      plan([
        { member_id: ana, amount: 4_000 },
        { member_id: ben, amount: -1_000 },
      ]),
    ).toThrow(/RECEIVERS_INVALID/);
  });

  it('keeps the rate source of an original in the group currency', () => {
    const { log, ana, ben } = flatGroup();
    const gbp = expensePayload(
      1_000,
      ana,
      [
        [ana, 500],
        [ben, 500],
      ],
      { rate_source: 'provider' },
    );
    log.add(DINNER, body('expense.created', gbp));
    const payload = planRefund(log.state, DINNER, { amount: 400, date: '2026-01-15', note: null });
    expect(payload.rate_source).toBe('provider');
  });

  it('keeps the rate of a foreign original as an own rate', () => {
    const { log, ana, ben } = flatGroup();
    const usd = expensePayload(
      1_000,
      ana,
      [
        [ana, 500],
        [ben, 500],
      ],
      {
        currency: 'USD',
        rate: '1.25',
        base_amount: 1_250,
        payers: [{ member_id: ana, amount: 1_000, base_amount: 1_250 }],
        shares: [
          { member_id: ana, amount: 500, base_amount: 625 },
          { member_id: ben, amount: 500, base_amount: 625 },
        ],
      },
    );
    log.add(DINNER, body('expense.created', usd));
    const r = refund(log, DINNER, 333);
    const data = log.state.expenses[r]?.data;
    expect([data?.currency, data?.rate, data?.rate_source, data?.base_amount]).toEqual([
      'USD',
      '1.25',
      'manual',
      -416,
    ]);
    expect(data?.shares.map((s) => [s.amount, s.base_amount])).toEqual([
      [-167, -209],
      [-166, -207],
    ]);
    refund(log, DINNER, 667);
    expect(zeroBalances(log.state)).toBe(true);
    sameFolds(log);
  });

  it('scales the computed shares of an item split, never its lines', () => {
    const { log, ana, ben } = flatGroup();
    const items = [
      { item_id: uid(KIND.item, 1), price: 3_000, assignees: [{ member_id: ana, weight: 1 }] },
      { item_id: uid(KIND.item, 2), price: 1_000, assignees: [{ member_id: ben, weight: 1 }] },
    ];
    const receipt = expensePayload(
      4_400,
      ana,
      [
        [ana, 3_300],
        [ben, 1_100],
      ],
      {
        split: {
          method: 'item',
          inputs: { items, discount: 0, tax: 0, tax_included: false, service: 400, tip: 0 },
        },
      },
    );
    log.add(DINNER, body('expense.created', receipt));
    const r = refund(log, DINNER, 1_100);
    expect(lines(log.state, r, 'shares')).toEqual([
      [ana, -825],
      [ben, -275],
    ]);
    expect(log.state.expenses[r]?.data.items).toEqual([]);
    sameFolds(log);
  });

  it('refuses an amount above what is left and an expense that cannot be refunded', () => {
    const { log } = dinnerGroup();
    const r = refund(log, DINNER, 9_000);
    const plan = (id: string, amount: number) => () =>
      planRefund(log.state, id, { amount, date: '2026-01-15', note: null });
    expect(plan(DINNER, 1_001)).toThrow(/AMOUNT_INVALID/);
    expect(plan(DINNER, 0)).toThrow(/AMOUNT_INVALID/);
    expect(plan(r, 1)).toThrow(/NOT_REFUNDABLE/);
    expect(plan(fresh(), 1)).toThrow(/NOT_REFUNDABLE/);
    refund(log, DINNER, 1_000);
    expect(plan(DINNER, 1)).toThrow(/NOT_REFUNDABLE/);
  });
});

describe('refund links in the fold (I29)', () => {
  /** A refund payload of `amount` that names `link`, with shares of Ana only. */
  function linked(ana: string, amount: number, link: string, extra: Record<string, unknown> = {}) {
    return expensePayload(-amount, ana, [[ana, -amount]], { refund_of: link, ...extra });
  }

  it('refuses refunds above the amount, and above one member share', () => {
    const { log, ana } = dinnerGroup();
    refund(log, DINNER, 9_000);
    const over = planRefund(log.state, DINNER, { amount: 1_000, date: '2026-01-15', note: null });
    expect(refusal(log, fresh(), body('expense.created', { ...over, amount: -1_001 }))).toBe(
      'INVARIANT_VIOLATION',
    );
    // Ana's share is 33.34; 9,000 gave her 30.00 back. 4.00 more for her alone is too much.
    expect(refusal(log, fresh(), body('expense.created', linked(ana, 400, DINNER)))).toBe(
      'INVARIANT_VIOLATION',
    );
    expect(refusal(log, fresh(), body('expense.created', linked(ana, 334, DINNER)))).toBe(
      undefined,
    );
  });

  it('refuses a refund of a refund, of nothing, of itself, and of a negative expense', () => {
    const { log, ana } = dinnerGroup();
    const r = refund(log, DINNER, 100);
    log.add(FREE, body('expense.created', expensePayload(-500, ana, [[ana, -500]])));
    const self = fresh();
    for (const [id, link] of [
      [fresh(), r],
      [fresh(), uid(KIND.entity, 99_999)],
      [self, self],
      [fresh(), FREE],
    ] as const) {
      expect(refusal(log, id, body('expense.created', linked(ana, 10, link)))).toBe(
        'INVARIANT_VIOLATION',
      );
    }
  });

  it('refuses a refund in another currency than the original', () => {
    const { log, ana } = dinnerGroup();
    const usd = linked(ana, 10, DINNER, {
      currency: 'USD',
      rate: '2',
      base_amount: -20,
      payers: [{ member_id: ana, amount: -10, base_amount: -20 }],
      shares: [{ member_id: ana, amount: -10, base_amount: -20 }],
    });
    expect(refusal(log, fresh(), body('expense.created', usd))).toBe('INVARIANT_VIOLATION');
  });

  it('keeps the link fixed: an update can neither drop nor add it', () => {
    const { log, ana } = dinnerGroup();
    const r = refund(log, DINNER, 100);
    const plain = expensePayload(-100, ana, [[ana, -100]]);
    expect(refusal(log, r, body('expense.updated', plain))).toBe('INVARIANT_VIOLATION');
    const other = uid(KIND.entity, 803);
    log.add(other, body('expense.created', expensePayload(-100, ana, [[ana, -100]])));
    expect(refusal(log, other, body('expense.updated', linked(ana, 100, DINNER)))).toBe(
      'INVARIANT_VIOLATION',
    );
    expect(refusal(log, r, body('expense.updated', linked(ana, 100, DINNER)))).toBe(undefined);
  });

  it('refuses an edit of the original that the refunds no longer fit', () => {
    const { log, ana, ben } = dinnerGroup();
    refund(log, DINNER, 3_000);
    const smaller = expensePayload(2_000, ana, [
      [ana, 1_000],
      [ben, 1_000],
    ]);
    expect(refusal(log, DINNER, body('expense.updated', smaller))).toBe('INVARIANT_VIOLATION');
    const negative = expensePayload(-9_000, ana, [[ana, -9_000]]);
    expect(refusal(log, DINNER, body('expense.updated', negative))).toBe('INVARIANT_VIOLATION');
    const larger = expensePayload(30_000, ana, [
      [ana, 10_000],
      [ben, 10_000],
      [CLEO, 10_000],
    ]);
    expect(refusal(log, DINNER, body('expense.updated', larger))).toBe(undefined);
  });

  it('deletes an original only after its refunds, and a deleted refund frees its amount', () => {
    const { log } = dinnerGroup();
    const a = refund(log, DINNER, 2_000);
    const b = refund(log, DINNER, 3_000);
    expect(refusal(log, DINNER, body('expense.deleted'))).toBe('INVARIANT_VIOLATION');
    log.add(a, body('expense.deleted'));
    expect(refundStatus(log.state, DINNER)).toMatchObject({ refunded: 3_000, remaining: 7_000 });
    expect(refusal(log, DINNER, body('expense.deleted'))).toBe('INVARIANT_VIOLATION');
    log.add(b, body('expense.deleted'));
    log.add(DINNER, body('expense.deleted'));
    expect(zeroBalances(log.state)).toBe(true);
    // A refund of a deleted expense cannot come back.
    expect(refusal(log, a, body('expense.restored'))).toBe('INVARIANT_VIOLATION');
    log.add(DINNER, body('expense.restored'));
    log.add(a, body('expense.restored'));
    sameFolds(log);
  });

  it('refuses to restore a refund that no longer fits', () => {
    const { log } = dinnerGroup();
    const a = refund(log, DINNER, 6_000);
    log.add(a, body('expense.deleted'));
    refund(log, DINNER, 5_000);
    expect(refusal(log, a, body('expense.restored'))).toBe('INVARIANT_VIOLATION');
  });

  it('refuses a rollback that deletes an original with refunds', () => {
    const { log } = dinnerGroup();
    log.add(DINNER, body('expense.deleted'));
    const deletedAt = log.events.at(-1)?.id ?? '';
    log.add(DINNER, body('expense.restored'));
    refund(log, DINNER, 1_000);
    expect(refusal(log, DINNER, rollbackBody('expense', deletedAt))).toBe('INVARIANT_VIOLATION');
    const target = { id: deletedAt, entity_type: 'expense' as const, entity_id: DINNER };
    expect(rollbackBlockReason(log.state, target)).toBe('REFUND_RULES');
  });

  it('lets an import rollback delete an original that has refunds; the refunds stay', () => {
    const { log, ana, ben } = flatGroup();
    const batchId = uid(KIND.batch, 1);
    const imported = uid(KIND.entity, 804);
    log.add(
      imported,
      body(
        'expense.created',
        expensePayload(1_000, ana, [
          [ana, 500],
          [ben, 500],
        ]),
      ),
      { batchId },
    );
    log.add(
      batchId,
      body('import.committed', {
        source: 'splitwise',
        file_sha256: 'f'.repeat(64),
        event_count: 1,
      }),
      { batchId },
    );
    const r = refund(log, imported, 400);
    log.add(batchId, body('batch.rolled_back', { target_batch_id: batchId }));
    expect(log.state.expenses[imported]?.deleted).toBe(true);
    expect(log.state.expenses[r]?.deleted).toBe(false);
    expect(refundOriginal(log.state, log.state.expenses[r] ?? ({} as never))?.id).toBe(imported);
    sameFolds(log);
  });
});

describe('refundStatus', () => {
  it('says none, partial, or full, with the refunds by date', () => {
    const { log } = dinnerGroup();
    expect(refundStatus(log.state, DINNER)).toMatchObject({ kind: 'none', refunded: 0 });
    const late = refund(log, DINNER, 1_000, '2026-02-01');
    const early = refund(log, DINNER, 1_000, '2026-01-20');
    const status = refundStatus(log.state, DINNER);
    expect(status).toMatchObject({ kind: 'partial', refunded: 2_000, remaining: 8_000 });
    expect(status?.refunds.map((r) => r.id)).toEqual([early, late]);
    expect(refundStatus(log.state, late)).toBe(null);
    log.add(DINNER, body('expense.updated', log.state.expenses[DINNER]?.data ?? {}));
    expect(refundStatus(log.state, DINNER)?.amount).toBe(10_000);
  });
});

describe('refunds in summaries', () => {
  it('reduce spending in the category of the original, in the month of the refund date', () => {
    const { log } = dinnerGroup();
    refund(log, DINNER, 2_500, '2026-02-03');
    const all = summarize(log.state, { from: null, to: null });
    expect(all.total).toBe(7_500);
    // Both entries have the category of the dinner, so they meet in one row.
    expect(all.byCategory.map((c) => [c.total, c.count])).toEqual([[7_500, 2]]);
    expect(all.byMonth).toEqual([
      { month: '2026-01', total: 10_000 },
      { month: '2026-02', total: -2_500 },
    ]);
  });

  it('keep the sub-category of the original and lower it and its parent (D37)', () => {
    const { log, ana } = flatGroup();
    const utilities = categoryById('utilities').entityId;
    const water = categoryById('water').entityId;
    const bins = fresh();
    log.add(bins, body('category.created', { name: 'Bins', icon: 'tag', parent_id: utilities }));
    const bill = (id: string, amount: number, category: string) =>
      log.add(
        id,
        body(
          'expense.created',
          expensePayload(amount, ana, [[ana, amount]], { category_id: category }),
        ),
      );
    const waterBill = fresh();
    const binFee = fresh();
    bill(waterBill, 6_000, water);
    bill(binFee, 1_500, bins);
    bill(fresh(), 2_000, utilities);
    log.add(
      budgetIdFor(log.state, water),
      body('budget.set', { category_id: water, amount: 5_000 }),
    );
    log.add(
      budgetIdFor(log.state, utilities),
      body('budget.set', { category_id: utilities, amount: 8_000 }),
    );
    const month = { from: '2026-01-01', to: '2026-01-31' };
    const before = budgetReport(log.state, summarize(log.state, month));
    expect(before.categories.map((l) => [l.name, l.spent, l.over])).toEqual([
      ['Utilities', 9_500, true],
      ['Water', 6_000, true],
    ]);

    const waterBack = refund(log, waterBill, 2_000, '2026-01-20');
    const binsBack = refund(log, binFee, 1_500, '2026-01-21');
    for (const [r, o] of [
      [waterBack, water],
      [binsBack, bins],
    ] as const) {
      expect(log.state.expenses[r]?.data.category_id).toBe(o);
      expect(categoryParentId(log.state, log.state.expenses[r]?.data.category_id ?? '')).toBe(
        utilities,
      );
    }

    const s = summarize(log.state, month);
    expect(s.total).toBe(6_000);
    expect(s.byCategory.map((c) => [c.categoryId, c.total, c.count])).toEqual([
      ['utilities', 6_000, 5],
    ]);
    expect(
      s.byCategory[0]?.subcategories.map((c) => [c.categoryId, c.total, c.count, c.remainder]),
    ).toEqual([
      ['water', 4_000, 2, false],
      [bins, 0, 2, false],
      ['utilities', 2_000, 1, true],
    ]);
    const after = budgetReport(log.state, s);
    expect(after.categories.map((l) => [l.name, l.spent, l.over])).toEqual([
      ['Utilities', 6_000, false],
      ['Water', 4_000, false],
    ]);
    expect(validateStateInvariants(log.state)).toEqual([]);
  });
});
