import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearReviewDraft, saveReviewDraft } from '../src/features/scan/draft-slot';
import { loadReviewDraft } from '../src/features/scan/draft-store';
import { buildExpensePayload } from '../src/features/expenses/form';
import { scanDraftOf } from '../src/features/scan/hand-off';
import {
  evaluateReview,
  reviewFromScan,
  type ReviewState,
  type ReviewTaxGroup,
} from '../src/features/scan/review';
import { costcoDraft } from './costco-support';
import { seedWithDan } from './expenses-support';
import { resetAll } from './helpers';
import { withLine } from './scan-support';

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
const review = (eggsCode: string | null = 'Z'): ReviewState => ({
  ...reviewFromScan(costcoDraft({ eggsCode }), [], defaults()),
  title: 'Costco',
});
const eggs = (s: ReviewState) => s.lines.find((l) => l.name === 'MEDIUM EGGS 5 DZN');
/** The review with the tax row of `code` changed as the person typed it. */
const withGroup = (s: ReviewState, code: string, change: Partial<ReviewTaxGroup>): ReviewState => ({
  ...s,
  taxGroups: s.taxGroups.map((g) => (g.code === code ? { ...g, ...change } : g)),
});

describe('the Costco UK receipt in the review', () => {
  it('reads codes, coupons, and the tax table into fields', () => {
    const s = review();
    expect(s.lines).toHaveLength(45);
    const dates = s.lines.filter((l) => l.name === 'PITD MEDJOOL DATE');
    expect(dates.map((l) => [l.price, l.coupon, l.taxCode])).toEqual([
      ['8.99', '4.50', 'Z'],
      ['8.99', '4.50', 'Z'],
    ]);
    expect(s.lines.filter((l) => l.coupon !== '')).toHaveLength(11);
    expect(s.taxGroups.map((x) => [x.code, x.rate, x.tax])).toEqual([
      ['A', '20', '32.74'],
      ['Z', '0', '0.00'],
    ]);
    expect(s.taxIncluded).toBe(false);
    expect(s.printedItemCount).toBe(45);
    expect(s.printedSavings).toBe(5000);
  });

  it('states items, coupons, tax, and the total to pay, and every check agrees', () => {
    const e = evaluateReview(review(), ctx());
    expect(e.ready).toBe(true);
    expect(e.check?.kind).toBe('match');
    expect(e.taxWarnings).toEqual([]);
    expect(e.totals).toMatchObject({
      items: 47201,
      itemCount: 45,
      coupons: 5000,
      discount: 0,
      tax: 3274,
      taxIncluded: false,
      toPay: 45475,
    });
    expect(e.totals?.groups).toEqual([
      { code: 'A', rate: '20', net: 16374, tax: 3274 },
      { code: 'Z', rate: '0', net: 25827, tax: 0 },
    ]);
  });

  it('keeps the code of every line in the draft and the coupons as display only', () => {
    const e = evaluateReview(review(), ctx());
    expect(e.draft?.lines.filter((l) => l.tax_code === 'A')).toHaveLength(14);
    expect(e.draft?.lines.filter((l) => l.tax_code === 'Z')).toHaveLength(31);
    expect(e.draft?.tax_groups?.map((x) => [x.code, x.amount])).toEqual([
      ['A', 3274],
      ['Z', 0],
    ]);
  });
});

describe('checking codes and groups', () => {
  it('a line with no code shows which number is off, and the chip fixes it', () => {
    let s = review(null);
    expect(eggs(s)?.taxCode).toBe('');
    let e = evaluateReview(s, ctx());
    // Group Z lacks the eggs: its lines no longer sum to the printed net.
    expect(e.taxWarnings).toEqual([{ code: 'tax_group_net_mismatch', tax_code: 'Z' }]);
    s = withLine(s, eggs(s)?.key as string, { taxCode: 'Z' });
    e = evaluateReview(s, ctx());
    expect(e.taxWarnings).toEqual([]);
  });

  it('a tax amount that is off gives the difference of the tax table', () => {
    const s = withGroup(review(), 'A', { tax: '30.00' });
    const e = evaluateReview(s, ctx());
    expect(e.taxWarnings.map((w) => w.code)).toContain('tax_groups_mismatch');
    const mismatch = e.taxWarnings.find((w) => w.code === 'tax_groups_mismatch');
    expect(mismatch?.difference_minor).toBe(274);
    expect(e.taxWarnings.map((w) => w.code)).toContain('tax_rate_mismatch');
    // The tax of the lines follows the table, so the total moves and the check says so.
    expect(e.totals?.tax).toBe(3000);
    expect(e.check?.kind).toBe('mismatch');
  });

  it('a count and a savings figure that differ are named', () => {
    const s = { ...review(), printedItemCount: 46, printedSavings: 4000 };
    const codes = evaluateReview(s, ctx()).taxWarnings.map((w) => w.code);
    expect(codes).toEqual(['item_count_mismatch', 'savings_mismatch']);
  });

  it('shares the tax that no group holds as before when a code is left off every line', () => {
    const base = review();
    const removed = {
      ...base,
      taxGroups: base.taxGroups.filter((g) => g.code !== 'Z'),
      lines: base.lines.map((l) => (l.taxCode === 'Z' ? { ...l, taxCode: '' } : l)),
    };
    expect(evaluateReview(removed, ctx()).draft?.tax_groups).toHaveLength(1);
  });

  it('refuses a code used twice or a rate that is not a percent', () => {
    const base = review();
    const [a, z] = base.taxGroups as [ReviewTaxGroup, ReviewTaxGroup];
    const twice = withGroup(base, 'Z', { code: 'A' });
    expect(evaluateReview(twice, ctx()).groupIssues[z.key]).toEqual({ code: true });
    expect(evaluateReview(twice, ctx()).ready).toBe(false);
    const rate = withGroup(base, 'A', { rate: '120' });
    expect(evaluateReview(rate, ctx()).groupIssues[a.key]).toEqual({ rate: true });
  });

  it('needs a new tax row filled in before saving', () => {
    const base = review();
    const empty: ReviewTaxGroup = { key: 'g9', code: 'B', rate: '', tax: '', printedNet: null };
    const e = evaluateReview({ ...base, taxGroups: [...base.taxGroups, empty] }, ctx());
    expect(e.ready).toBe(false);
  });

  it('a coupon larger than the price is a field problem on its line', () => {
    const s = review();
    const line = s.lines[0] as { key: string };
    const e = evaluateReview(withLine(s, line.key, { coupon: '99.00' }), ctx());
    expect(e.lineIssues[line.key]?.coupon).toBe(true);
    expect(e.ready).toBe(false);
  });

  it('turning tax on top into prices with tax keeps the switch the person chose', () => {
    const e = evaluateReview({ ...review(), taxIncluded: true }, ctx());
    expect(e.totals?.taxIncluded).toBe(true);
    expect(e.check?.kind).toBe('mismatch');
  });
});

describe('handing over and keeping the review', () => {
  it('hands codes, coupons, and the tax table to the expense form, which saves them', () => {
    const ids = [g.ana, g.ben, g.chloe, g.dan];
    const form = scanDraftOf(review(), { groupMemberIds: ids });
    const { split } = form.draft;
    const lines = split.items.lines.map((l) => ({ ...l, assignees: [g.ana] }));
    const draft = { ...form.draft, split: { ...split, items: { ...split.items, lines } } };
    const payload = buildExpensePayload(draft, { currency: 'GBP', groupMemberIds: ids });
    if (payload.split.method !== 'item') throw new Error('not an item split');
    const { inputs } = payload.split;
    expect(inputs.tax).toBe(3274);
    expect(inputs.tax_included).toBe(false);
    expect(inputs.tax_groups).toEqual([
      { code: 'A', rate: '20', amount: 3274 },
      { code: 'Z', rate: '0', amount: 0 },
    ]);
    expect(['A', 'Z']).toEqual(expect.arrayContaining(inputs.items.map((i) => i.tax_code)));
    expect(inputs.items.some((i) => i.coupon !== undefined)).toBe(true);
    expect(payload.amount).toBe(45475);
  });

  it('keeps and restores the tax fields of a review kept in the session', () => {
    const s = review();
    saveReviewDraft(g.groupId, s);
    const back = loadReviewDraft(g.groupId);
    expect(back?.taxGroups).toEqual(s.taxGroups);
    expect(back?.lines.map((l) => [l.taxCode, l.coupon])).toEqual(
      s.lines.map((l) => [l.taxCode, l.coupon]),
    );
    expect([back?.printedItemCount, back?.printedSavings]).toEqual([45, 5000]);
    clearReviewDraft(g.groupId);
    expect(loadReviewDraft(g.groupId)).toBeNull();
  });

  it('reads a review kept before tax codes existed', () => {
    const s = reviewFromScan(
      { ...costcoDraft(), tax_groups: [], items: costcoDraft().items.slice(0, 2) },
      [],
      defaults(),
    );
    const old = JSON.parse(JSON.stringify({ v: 1, state: s })) as {
      state: Record<string, unknown>;
    };
    delete old.state.taxGroups;
    delete old.state.nextGroupKey;
    delete old.state.printedItemCount;
    delete old.state.printedSavings;
    for (const l of old.state.lines as Record<string, unknown>[]) {
      delete l.coupon;
      delete l.taxCode;
    }
    // Stored under the real key by the store itself, then rewritten without the new fields.
    saveReviewDraft(g.groupId, s);
    const key = Object.keys({ ...window.sessionStorage })[0] as string;
    window.sessionStorage.setItem(key, JSON.stringify(old));
    const back = loadReviewDraft(g.groupId);
    expect(back?.taxGroups).toEqual([]);
    const lines = back?.lines ?? [];
    expect(lines.map(({ taxCode, coupon }) => ({ taxCode, coupon }))).toEqual(
      lines.map(() => ({ taxCode: '', coupon: '' })),
    );
  });
});
