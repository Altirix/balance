import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ExpenseCreatedPayload, newId } from '@balance/schema';
import { loadState } from '../src/group/local';
import { clearReviewDraft, saveReviewDraft } from '../src/features/scan/draft-slot';
import { loadReviewDraft } from '../src/features/scan/draft-store';
import {
  applyTotalFix,
  canAddLine,
  deleteLine,
  editLine,
  emptyReview,
  evaluateReview,
  newLine,
  reviewFromScan,
  warningPlace,
  type ReviewState,
} from '../src/features/scan/review';
import { saveReceipt, ScanSaveError } from '../src/features/scan/save';
import { getDb } from '../src/db/schema';
import { outboxEvents, seedWithDan } from './expenses-support';
import { resetAll } from './helpers';
import { gbpDraft, restaurantDraft } from './scan-support';

type Seeded = Awaited<ReturnType<typeof seedWithDan>>;
let g: Seeded;

beforeEach(async () => {
  g = await seedWithDan();
});
afterEach(async () => {
  window.sessionStorage.clear();
  await resetAll();
});

const defaults = () => ({ date: '2025-11-02', payerId: g.ana, currency: 'GBP' });
const ctx = () => ({ groupMemberIds: [g.ana, g.ben, g.chloe, g.dan] });
const withTitle = (s: ReviewState): ReviewState => ({ ...s, title: 'Dinner' });

describe('reviewFromScan', () => {
  it('turns every scanned value into text and the receipt discount into a discount line', () => {
    const s = reviewFromScan(restaurantDraft(), [], { ...defaults(), currency: 'GBP' });
    expect(s.currency).toBe('USD');
    expect(s.scanned).toBe(true);
    expect(s.lines.map((l) => [l.kind, l.name, l.quantity, l.price])).toEqual([
      ['item', 'Pasta', '', '14.50'],
      ['item', 'Steak', '', '16.00'],
      ['item', 'Lemonade', '2', '8.40'],
      ['discount', 'Discount', '', '3.00'],
    ]);
    expect([s.tax, s.tip, s.total, s.service]).toEqual(['', '4.00', '39.90', '']);
    expect(s.taxIncluded).toBe(false);
  });

  it('reads tax included and the service charge, and zero decimal currencies', () => {
    const s = reviewFromScan(
      {
        currency: 'JPY',
        items: [{ name: 'Ramen', quantity: 1, unit_minor: 900, line_minor: 900 }],
        tax_minor: 81,
        tax_included: true,
        service_minor: 50,
        tip_minor: 0,
        discount_minor: 0,
        total_minor: 950,
      },
      [],
      defaults(),
    );
    expect(s.taxIncluded).toBe(true);
    expect([s.tax, s.service, s.lines[0]?.price]).toEqual(['81', '50', '900']);
  });

  it('puts warnings with an index on their line and the rest beside their field', () => {
    const s = reviewFromScan(
      gbpDraft(),
      [
        { code: 'item_price_invalid', index: 1 },
        { code: 'item_name_missing', index: 0 },
        { code: 'quantity_not_whole', index: 0 },
        { code: 'tax_included_unknown' },
        { code: 'total_mismatch', difference_minor: 120 },
        { code: 'amount_invalid', field: 'tip' },
        { code: 'currency_differs' },
      ],
      defaults(),
    );
    expect(s.lines[0]?.warnings).toEqual(['item_name_missing', 'quantity_not_whole']);
    expect(s.lines[1]?.warnings).toEqual(['item_price_invalid']);
    expect(s.warnings.map(warningPlace)).toEqual(['tax', 'total', 'tip', 'currency']);
  });

  it('clears a line warning only when its own field is edited', () => {
    const s = reviewFromScan(
      gbpDraft(),
      [
        { code: 'item_price_invalid', index: 1 },
        { code: 'item_amount_outlier', index: 1 },
      ],
      defaults(),
      // The on-device reader doubts line 1 too.
      { checkItems: [1], checkLines: [], notes: [], suggestServer: false },
    );
    expect(s.warnings).toEqual([]);
    const key = s.lines[1]?.key ?? '';
    expect(s.lines[1]?.warnings).toEqual([
      'item_price_invalid',
      'item_amount_outlier',
      'item_check',
    ]);
    expect(editLine(s, key, { quantity: '2' }).lines[1]?.warnings).toEqual([
      'item_price_invalid',
      'item_amount_outlier',
      'item_check',
    ]);
    expect(editLine(s, key, { name: 'Pie' }).lines[1]?.warnings).toEqual([
      'item_price_invalid',
      'item_amount_outlier',
    ]);
    expect(editLine(s, key, { price: '2.00' }).lines[1]?.warnings).toEqual([]);
  });

  it('keeps hostile text as plain text', () => {
    const s = reviewFromScan(
      gbpDraft({
        items: [
          { name: '<img src=x onerror=alert(1)>', quantity: 1, unit_minor: 100, line_minor: 100 },
        ],
      }),
      [],
      defaults(),
    );
    expect(s.lines[0]?.name).toBe('<img src=x onerror=alert(1)>');
  });
});

describe('evaluateReview', () => {
  it('matches the printed total of the restaurant receipt', () => {
    const s = withTitle(reviewFromScan(restaurantDraft(), [], defaults()));
    const e = evaluateReview(s, ctx());
    expect(e.check).toEqual({ kind: 'match', computed: 3990, stated: 3990 });
    expect(e.ready).toBe(true);
  });

  it('adds tax unless the prices include it', () => {
    const s = withTitle(reviewFromScan(gbpDraft(), [], defaults()));
    expect(evaluateReview(s, ctx()).computed).toBe(840);
    expect(evaluateReview({ ...s, taxIncluded: true }, ctx()).computed).toBe(700);
    expect(evaluateReview({ ...s, taxIncluded: true }, ctx()).check?.kind).toBe('mismatch');
  });

  it('reports a mismatch with the difference and blocks saving', () => {
    const base = withTitle(reviewFromScan(gbpDraft(), [], defaults()));
    const s = editLine(base, base.lines[0]?.key ?? '', { price: '4.00' });
    const e = evaluateReview(s, ctx());
    expect(e.check).toMatchObject({ kind: 'mismatch', difference: 100 });
    expect(e.ready).toBe(false);
  });

  it('fix "Add an adjustment line" adds the difference as one line', () => {
    const base = withTitle(reviewFromScan(gbpDraft(), [], defaults()));
    const low = editLine(base, base.lines[0]?.key ?? '', { price: '4.00' });
    const fixed = applyTotalFix(low, evaluateReview(low, ctx()), 'adjustment_line');
    const added = fixed.lines[fixed.lines.length - 1];
    expect([added?.kind, added?.price, added?.name]).toEqual(['item', '1.00', 'Adjustment']);
    expect(evaluateReview(fixed, ctx()).check?.kind).toBe('match');
  });

  it('fix "Add an adjustment line" for lines that are too high adds a discount line', () => {
    const base = withTitle(reviewFromScan(gbpDraft(), [], defaults()));
    const high = editLine(base, base.lines[0]?.key ?? '', { price: '6.00' });
    const e = evaluateReview(high, ctx());
    expect(e.check).toMatchObject({ kind: 'mismatch', difference: -100 });
    const fixed = applyTotalFix(high, e, 'adjustment_line');
    const added = fixed.lines[fixed.lines.length - 1];
    expect([added?.kind, added?.price]).toEqual(['discount', '1.00']);
    expect(evaluateReview(fixed, ctx()).check?.kind).toBe('match');
  });

  it('fix "Use the sum of the lines" sets the printed total to the sum', () => {
    const base = withTitle(reviewFromScan(gbpDraft(), [], defaults()));
    const low = editLine(base, base.lines[0]?.key ?? '', { price: '4.00' });
    const fixed = applyTotalFix(low, evaluateReview(low, ctx()), 'use_computed_total');
    expect(fixed.total).toBe('7.40');
    expect(fixed.lines).toHaveLength(low.lines.length);
    expect(evaluateReview(fixed, ctx()).check?.kind).toBe('match');
  });

  it('does nothing for a fix when the total matches', () => {
    const s = withTitle(reviewFromScan(gbpDraft(), [], defaults()));
    expect(applyTotalFix(s, evaluateReview(s, ctx()), 'adjustment_line')).toBe(s);
  });

  it('has no check problem when no total is printed', () => {
    const s = withTitle(reviewFromScan(gbpDraft({ total_minor: null }), [], defaults()));
    const e = evaluateReview(s, ctx());
    expect(e.check?.kind).toBe('no_stated_total');
    expect(e.ready).toBe(true);
  });

  it('flags bad prices, quantities, and names beside their field', () => {
    let s = withTitle(reviewFromScan(gbpDraft(), [], defaults()));
    s = editLine(s, s.lines[0]?.key ?? '', { price: '', quantity: '0' });
    s = editLine(s, s.lines[1]?.key ?? '', { name: 'bad‮text' });
    const e = evaluateReview(s, ctx());
    expect(e.lineIssues[s.lines[0]?.key ?? '']).toMatchObject({
      price: { error: 'empty' },
      quantity: true,
    });
    expect(e.lineIssues[s.lines[1]?.key ?? '']).toMatchObject({ name: true });
    expect(e.input).toBeNull();
    expect(e.ready).toBe(false);
  });

  it('flags too many decimals and a bad tax field', () => {
    let s = withTitle(reviewFromScan(gbpDraft(), [], defaults()));
    s = editLine(s, s.lines[0]?.key ?? '', { price: '1.234' });
    s = { ...s, tax: '1.234' };
    const e = evaluateReview(s, ctx());
    expect(e.lineIssues[s.lines[0]?.key ?? '']?.price?.error).toBe('precision');
    expect(e.fieldIssues.tax?.error).toBe('precision');
  });

  it('needs a line, a title, a date, and a payer', () => {
    const empty = emptyReview(defaults());
    const e = evaluateReview(deleteLine(empty, empty.lines[0]?.key ?? ''), ctx());
    expect(e.structure).toBe('RECEIPT_NO_ITEMS');
    const s = {
      ...reviewFromScan(gbpDraft(), [], defaults()),
      title: '',
      date: 'x',
      payerId: 'nobody',
    };
    const f = evaluateReview(s, ctx());
    expect([f.titleError, f.dateError, f.payerError, f.ready]).toEqual([
      'title',
      true,
      true,
      false,
    ]);
  });

  it('sends discount lines into the receipt discount and refuses a discount over the items', () => {
    const s = withTitle(reviewFromScan(restaurantDraft(), [], defaults()));
    const big = editLine(s, s.lines[3]?.key ?? '', { price: '99.00' });
    expect(evaluateReview(big, ctx()).ready).toBe(false);
    expect(evaluateReview(s, ctx()).draft?.discount).toBe(300);
  });

  it('does not save a receipt that adds up to nothing', () => {
    let s = withTitle(
      reviewFromScan(gbpDraft({ total_minor: null, tax_minor: 0 }), [], defaults()),
    );
    const sum = evaluateReview(s, ctx()).computed ?? 0;
    s = newLine(s, 'discount');
    s = editLine(s, s.lines[s.lines.length - 1]?.key ?? '', { price: (sum / 100).toFixed(2) });
    const e = evaluateReview(s, ctx());
    expect(e.computed).toBe(0);
    expect(e.ready).toBe(false);
  });

  it('lets a coupon take a line down to zero, but not below', () => {
    const s = withTitle(reviewFromScan(gbpDraft({ total_minor: null }), [], defaults()));
    const line = s.lines[1] as ReviewState['lines'][number];
    const equal = evaluateReview(editLine(s, line.key, { coupon: line.price }), ctx());
    expect(equal.lineIssues[line.key]).toBeUndefined();
    expect(equal.ready).toBe(true);
    const over = editLine(s, line.key, { coupon: (Number(line.price) + 0.01).toFixed(2) });
    expect(evaluateReview(over, ctx()).lineIssues[line.key]?.coupon).toBe(true);
  });

  it('limits the number of lines', () => {
    let s = emptyReview(defaults());
    for (let i = 0; i < 400; i += 1) if (canAddLine(s)) s = newLine(s);
    expect(s.lines).toHaveLength(200);
    expect(canAddLine(s)).toBe(false);
  });
});

describe('review draft storage', () => {
  it('keeps and restores a review, and drops it on request', () => {
    const s = withTitle(reviewFromScan(restaurantDraft(), [{ code: 'total_missing' }], defaults()));
    saveReviewDraft(g.groupId, { ...s, keepOriginals: true, keepWhole: true });
    const back = loadReviewDraft(g.groupId);
    // The originals are not kept with the draft; the scan index and positions of the lines are
    // memory only (the pictures are gone after a reload).
    expect(back).toEqual({
      ...s,
      keepOriginals: false,
      keepWhole: true,
      lines: s.lines.map((l) => {
        const { scanIndex, position, ...rest } = l;
        void scanIndex;
        void position;
        return rest;
      }),
    });
    clearReviewDraft(g.groupId);
    expect(loadReviewDraft(g.groupId)).toBeNull();
  });

  it('keeps where the parts came from, and drops a draft whose fields do not read', () => {
    const s = withTitle(reviewFromScan(gbpDraft(), [], defaults()));
    const pdf = { kind: 'pdf', pages: 2, pictured: [2], image: false } as const;
    const merge = { photos: 3, unreadable: [{ photo: 2, reason: 'not_image' }], messages: ['m'] };
    for (const pieces of [pdf, { kind: 'screenshot', strips: 4 } as const]) {
      saveReviewDraft(g.groupId, { ...s, merge: { ...merge, pieces } });
      expect(loadReviewDraft(g.groupId)?.merge).toEqual({ ...merge, pieces });
    }
    const key = `balance:scan-review:${g.groupId}`;
    const broken: Record<string, unknown>[] = [
      { lines: [{ key: 'l1', kind: 'other', name: '', quantity: '', price: '' }] },
      { taxGroups: [{ key: 'g1', code: 'A' }] },
      { payers: { several: false, included: [1], amounts: {} } },
      { payers: { several: true, entry: 'shares', included: [], amounts: {} } },
      { title: 3 },
    ];
    for (const change of broken) {
      window.sessionStorage.setItem(key, JSON.stringify({ v: 1, state: { ...s, ...change } }));
      expect(loadReviewDraft(g.groupId)).toBeNull();
    }
    const odd = { ...s, merge: { photos: 0, unreadable: [], messages: [] }, source: 'x' };
    window.sessionStorage.setItem(key, JSON.stringify({ v: 1, state: odd }));
    expect(loadReviewDraft(g.groupId)).toMatchObject({ merge: null, source: 'server' });
  });

  it('keeps the service charge choice, and reads an older draft as in proportion', () => {
    const s = withTitle(reviewFromScan(gbpDraft({ service_minor: 60 }), [], defaults()));
    saveReviewDraft(g.groupId, { ...s, serviceSplit: { mode: 'equal' } });
    expect(loadReviewDraft(g.groupId)?.serviceSplit).toEqual({ mode: 'equal' });
    const key = `balance:scan-review:${g.groupId}`;
    const kept = JSON.parse(window.sessionStorage.getItem(key) ?? '{}') as {
      state: Record<string, unknown>;
    };
    delete kept.state.serviceSplit;
    window.sessionStorage.setItem(key, JSON.stringify(kept));
    expect(loadReviewDraft(g.groupId)?.serviceSplit).toEqual({ mode: 'proportional' });
    kept.state.serviceSplit = { mode: 'member' };
    window.sessionStorage.setItem(key, JSON.stringify(kept));
    expect(loadReviewDraft(g.groupId)?.serviceSplit).toEqual({ mode: 'proportional' });
  });

  it('keeps whether the category was chosen by hand, and reads an older draft as chosen (D41)', () => {
    const s = withTitle(reviewFromScan(gbpDraft(), [], defaults()));
    expect(s.categoryTouched).toBe(false);
    saveReviewDraft(g.groupId, s);
    expect(loadReviewDraft(g.groupId)?.categoryTouched).toBe(false);
    saveReviewDraft(g.groupId, { ...s, categoryTouched: true });
    expect(loadReviewDraft(g.groupId)?.categoryTouched).toBe(true);
    const key = `balance:scan-review:${g.groupId}`;
    const kept = JSON.parse(window.sessionStorage.getItem(key) ?? '{}') as {
      state: Record<string, unknown>;
    };
    delete kept.state.categoryTouched;
    window.sessionStorage.setItem(key, JSON.stringify(kept));
    expect(loadReviewDraft(g.groupId)?.categoryTouched).toBe(true);
  });

  it('never stores an image', () => {
    saveReviewDraft(g.groupId, reviewFromScan(restaurantDraft(), [], defaults()));
    const raw = window.sessionStorage.getItem(`balance:scan-review:${g.groupId}`) ?? '';
    expect(raw).not.toMatch(/blob|data:image|base64/);
  });

  it('ignores a draft that is damaged, of another version, or of the wrong shape', () => {
    const key = `balance:scan-review:${g.groupId}`;
    for (const bad of [
      'not json',
      '{"v":99,"state":{}}',
      '{"v":1,"state":{"lines":[{"key":1}]}}',
      '{"v":1,"state":null}',
      '[]',
    ]) {
      window.sessionStorage.setItem(key, bad);
      expect(loadReviewDraft(g.groupId)).toBeNull();
    }
  });
});

describe('saveReceipt', () => {
  const who = () => ({ groupId: g.groupId, memberId: g.ana });

  async function created() {
    const events = await outboxEvents();
    const event = events.find((e) => e.type === 'expense.created');
    if (event === undefined) throw new Error('no expense.created');
    return event;
  }

  it('queues an open receipt that nobody counts yet, with the right amounts', async () => {
    const state = withTitle(reviewFromScan(gbpDraft(), [], defaults()));
    const id = await saveReceipt({
      state,
      ...who(),
      baseCurrency: 'GBP',
      groupMemberIds: ctx().groupMemberIds,
      rate: null,
      photo: null,
    });
    const event = await created();
    expect(event.entity_id).toBe(id);
    const payload = ExpenseCreatedPayload.parse(event.payload);
    expect(payload).toMatchObject({
      title: 'Dinner',
      amount: 840,
      currency: 'GBP',
      expense_date: '2025-11-02',
    });
    expect(payload.split.method).toBe('item');
    expect(payload.payers).toEqual([expect.objectContaining({ member_id: g.ana, amount: 840 })]);
    // Open receipt (I21): the shares are the payer lines, so no balance moves.
    expect(payload.shares.map((s) => [s.member_id, s.amount])).toEqual([[g.ana, 840]]);
    expect(payload.items.map((i) => [i.kind, i.label, i.amount])).toEqual([
      ['item', 'Tea', 500],
      ['item', 'Cake', 200],
      ['tax', 'Tax', 140],
    ]);
    // The projection accepts it and shows an expense with open lines.
    const record = (await loadState(g.groupId)).expenses[id];
    expect(record?.data.title).toBe('Dinner');
    expect(record?.deleted).toBe(false);
  });

  it('keeps the choice for the service charge (04 Algorithms 3.16)', async () => {
    const state = withTitle({
      ...reviewFromScan(gbpDraft({ service_minor: 60, total_minor: 900 }), [], defaults()),
      serviceSplit: { mode: 'member', member_id: g.dan as never },
    });
    await saveReceipt({
      state,
      ...who(),
      baseCurrency: 'GBP',
      groupMemberIds: ctx().groupMemberIds,
      rate: null,
      photo: null,
    });
    const payload = ExpenseCreatedPayload.parse((await created()).payload);
    if (payload.split.method !== 'item') throw new Error('item split expected');
    expect(payload.split.inputs.service).toBe(60);
    expect(payload.split.inputs.service_split).toEqual({ mode: 'member', member_id: g.dan });
  });

  it('refuses to save when the fee payer is not in the group', () => {
    const state = withTitle({
      ...reviewFromScan(gbpDraft({ service_minor: 60, total_minor: 900 }), [], defaults()),
      serviceSplit: { mode: 'member', member_id: newId() as never },
    });
    const evaluation = evaluateReview(state, ctx());
    expect(evaluation.serviceSplitError).toBe(true);
    expect(evaluation.ready).toBe(false);
    // With no service charge the choice is not used, so it blocks nothing.
    const none = evaluateReview({ ...state, service: '', total: '8.40' }, ctx());
    expect(none.serviceSplitError).toBe(false);
    expect(none.ready).toBe(true);
  });

  it('keeps the receipt discount and service, and the tax included flag', async () => {
    const state = withTitle({
      ...reviewFromScan(restaurantDraft({ tax_minor: 100, tax_included: true }), [], {
        ...defaults(),
        currency: 'USD',
      }),
      currency: 'USD',
    });
    const id = await saveReceipt({
      state,
      ...who(),
      baseCurrency: 'GBP',
      groupMemberIds: ctx().groupMemberIds,
      rate: { status: 'ready', rate: '0.8', source: 'manual', rateDate: null },
      photo: null,
    });
    expect(id).toBeTruthy();
    const payload = ExpenseCreatedPayload.parse((await created()).payload);
    expect(payload).toMatchObject({
      currency: 'USD',
      amount: 3990,
      rate: '0.8',
      rate_source: 'manual',
      base_amount: 3192,
    });
    expect(payload.split.method === 'item' && payload.split.inputs.tax_included).toBe(true);
    expect(payload.items.map((i) => i.kind)).toEqual([
      'item',
      'item',
      'item',
      'discount',
      'tax',
      'tip',
    ]);
  });

  it('writes several payers and leaves a foreign receipt without a rate unsaved', async () => {
    const state = withTitle(reviewFromScan(gbpDraft(), [], defaults()));
    const two: ReviewState = {
      ...state,
      payers: {
        several: true,
        included: [g.ana, g.ben],
        amounts: { [g.ana]: '5.00', [g.ben]: '3.40' },
      },
    };
    await saveReceipt({
      state: two,
      ...who(),
      baseCurrency: 'GBP',
      groupMemberIds: ctx().groupMemberIds,
      rate: null,
      photo: null,
    });
    const payload = ExpenseCreatedPayload.parse((await created()).payload);
    expect(payload.payers.map((p) => [p.member_id, p.amount]).sort()).toEqual(
      [
        [g.ana, 500],
        [g.ben, 340],
      ].sort(),
    );

    await getDb().outbox.clear();
    const foreign = withTitle(reviewFromScan(restaurantDraft(), [], defaults()));
    await expect(
      saveReceipt({
        state: foreign,
        ...who(),
        baseCurrency: 'GBP',
        groupMemberIds: ctx().groupMemberIds,
        rate: null,
        photo: null,
      }),
    ).rejects.toMatchObject({ reason: 'rate' });
    expect(await outboxEvents()).toHaveLength(0);
  });

  it('refuses a review that is not ready, and queues nothing', async () => {
    const base = withTitle(reviewFromScan(gbpDraft(), [], defaults()));
    const bad = editLine(base, base.lines[0]?.key ?? '', { price: '4.00' });
    const call = saveReceipt({
      state: bad,
      ...who(),
      baseCurrency: 'GBP',
      groupMemberIds: ctx().groupMemberIds,
      rate: null,
      photo: null,
    });
    await expect(call).rejects.toBeInstanceOf(ScanSaveError);
    expect(await outboxEvents()).toHaveLength(0);
  });

  it('saves a receipt typed by hand', async () => {
    let s = withTitle(emptyReview(defaults()));
    s = editLine(s, s.lines[0]?.key ?? '', { name: 'Coffee', price: '3.20' });
    await saveReceipt({
      state: s,
      ...who(),
      baseCurrency: 'GBP',
      groupMemberIds: ctx().groupMemberIds,
      rate: null,
      photo: null,
    });
    expect(ExpenseCreatedPayload.parse((await created()).payload)).toMatchObject({ amount: 320 });
  });
});
