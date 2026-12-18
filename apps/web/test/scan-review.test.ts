import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearReviewDraft, saveReviewDraft } from '../src/features/scan/draft-slot';
import { loadReviewDraft } from '../src/features/scan/draft-store';
import {
  emptyReview,
  evaluateReview,
  newLine,
  reviewFromScan,
  warningPlace,
  type ReviewState,
} from '../src/features/scan/review';
import { seedWithDan } from './expenses-support';
import { resetAll } from './helpers';
import { gbpDraft, restaurantDraft, withLine } from './scan-support';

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
    const s = withLine(base, base.lines[0]?.key ?? '', { price: '4.00' });
    const e = evaluateReview(s, ctx());
    expect(e.check).toMatchObject({ kind: 'mismatch', difference: 100 });
    expect(e.ready).toBe(false);
  });

  it('has no check problem when no total is printed', () => {
    const s = withTitle(reviewFromScan(gbpDraft({ total_minor: null }), [], defaults()));
    const e = evaluateReview(s, ctx());
    expect(e.check?.kind).toBe('no_stated_total');
    expect(e.ready).toBe(true);
  });

  it('flags bad prices, quantities, and names beside their field', () => {
    let s = withTitle(reviewFromScan(gbpDraft(), [], defaults()));
    s = withLine(s, s.lines[0]?.key ?? '', { price: '', quantity: '0' });
    s = withLine(s, s.lines[1]?.key ?? '', { name: 'bad‮text' });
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
    s = withLine(s, s.lines[0]?.key ?? '', { price: '1.234' });
    s = { ...s, tax: '1.234' };
    const e = evaluateReview(s, ctx());
    expect(e.lineIssues[s.lines[0]?.key ?? '']?.price?.error).toBe('precision');
    expect(e.fieldIssues.tax?.error).toBe('precision');
  });

  it('needs a line, a title, a date, and a payer', () => {
    const e = evaluateReview(emptyReview(defaults()), ctx());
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
    const big = withLine(s, s.lines[3]?.key ?? '', { price: '99.00' });
    expect(evaluateReview(big, ctx()).ready).toBe(false);
    expect(evaluateReview(s, ctx()).draft?.discount).toBe(300);
  });

  it('does not save a receipt that adds up to nothing', () => {
    let s = withTitle(
      reviewFromScan(gbpDraft({ total_minor: null, tax_minor: 0 }), [], defaults()),
    );
    const sum = evaluateReview(s, ctx()).computed ?? 0;
    s = newLine(s, 'discount');
    s = withLine(s, s.lines[s.lines.length - 1]?.key ?? '', { price: (sum / 100).toFixed(2) });
    const e = evaluateReview(s, ctx());
    expect(e.computed).toBe(0);
    expect(e.ready).toBe(false);
  });

  it('lets a coupon take a line down to zero, but not below', () => {
    const s = withTitle(reviewFromScan(gbpDraft({ total_minor: null }), [], defaults()));
    const line = s.lines[1] as ReviewState['lines'][number];
    const equal = evaluateReview(withLine(s, line.key, { coupon: line.price }), ctx());
    expect(equal.lineIssues[line.key]).toBeUndefined();
    expect(equal.ready).toBe(true);
    const over = withLine(s, line.key, { coupon: (Number(line.price) + 0.01).toFixed(2) });
    expect(evaluateReview(over, ctx()).lineIssues[line.key]?.coupon).toBe(true);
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
