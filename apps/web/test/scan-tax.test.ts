import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ExpenseCreatedPayload } from '@balance/schema';
import { clearReviewDraft, saveReviewDraft } from '../src/features/scan/draft-slot';
import { loadReviewDraft } from '../src/features/scan/draft-store';
import {
  addTaxGroup,
  deleteTaxGroup,
  editLine,
  editTaxGroup,
  evaluateReview,
  nextTaxCode,
  reviewFromScan,
  taxCodesOf,
  type ReviewState,
} from '../src/features/scan/review';
import { saveReceipt } from '../src/features/scan/save';
import { loadState } from '../src/group/local';
import { costcoDraft } from './costco-support';
import { outboxEvents, seedWithDan } from './expenses-support';
import { resetAll } from './helpers';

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

describe('editing codes and groups', () => {
  it('a chip cycles through none, each code, and back to none', () => {
    const s = review();
    expect(taxCodesOf(s)).toEqual(['A', 'Z']);
    expect(nextTaxCode(s, '')).toBe('A');
    expect(nextTaxCode(s, 'A')).toBe('Z');
    expect(nextTaxCode(s, 'Z')).toBe('');
    expect(nextTaxCode({ ...s, taxGroups: [] }, '')).toBe('');
    expect(nextTaxCode(s, 'Q')).toBe('A');
  });

  it('a line with no code shows which number is off, and the chip fixes it', () => {
    let s = review(null);
    expect(eggs(s)?.taxCode).toBe('');
    let e = evaluateReview(s, ctx());
    // Group Z lacks the eggs: its lines no longer sum to the printed net.
    expect(e.taxWarnings).toEqual([{ code: 'tax_group_net_mismatch', tax_code: 'Z' }]);
    s = editLine(s, eggs(s)?.key as string, { taxCode: 'Z' });
    e = evaluateReview(s, ctx());
    expect(e.taxWarnings).toEqual([]);
  });

  it('a tax amount that is off gives the difference of the tax table', () => {
    const a = review().taxGroups[0] as { key: string };
    const s = editTaxGroup(review(), a.key, { tax: '30.00' });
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

  it('renaming a code renames it on its lines, removing it clears them', () => {
    const base = review();
    const z = base.taxGroups[1] as { key: string };
    const renamed = editTaxGroup(base, z.key, { code: 'z0' });
    expect(taxCodesOf(renamed)).toEqual(['A', 'Z0']);
    expect(renamed.lines.filter((l) => l.taxCode === 'Z0')).toHaveLength(31);
    expect(evaluateReview(renamed, ctx()).taxWarnings).toEqual([]);
    const removed = deleteTaxGroup(base, z.key);
    expect(taxCodesOf(removed)).toEqual(['A']);
    expect(removed.lines.filter((l) => l.taxCode === 'Z')).toHaveLength(0);
    // The tax that no group holds is shared as before; the table still adds up to the tax.
    expect(evaluateReview(removed, ctx()).draft?.tax_groups).toHaveLength(1);
    // Removing one of two rows with the same code leaves the code on its lines.
    const twice = editTaxGroup(addTaxGroup(base), `g${base.nextGroupKey}`, { code: 'Z' });
    const one = deleteTaxGroup(twice, z.key);
    expect(one.lines.filter((l) => l.taxCode === 'Z')).toHaveLength(31);
  });

  it('refuses a code used twice or a rate that is not a percent', () => {
    const base = review();
    const [a, z] = base.taxGroups as { key: string }[];
    const twice = editTaxGroup(base, (z as { key: string }).key, { code: 'A' });
    expect(evaluateReview(twice, ctx()).groupIssues[(z as { key: string }).key]).toEqual({
      code: true,
    });
    expect(evaluateReview(twice, ctx()).ready).toBe(false);
    const rate = editTaxGroup(base, (a as { key: string }).key, { rate: '120' });
    expect(evaluateReview(rate, ctx()).groupIssues[(a as { key: string }).key]).toEqual({
      rate: true,
    });
  });

  it('adds a row with the next free letter, and at most 8', () => {
    let s = review();
    s = addTaxGroup(s);
    expect(s.taxGroups[2]?.code).toBe('B');
    for (let i = 0; i < 10; i += 1) s = addTaxGroup(s);
    expect(s.taxGroups).toHaveLength(8);
    // A new row has no tax and no rate yet: it must be filled in before saving.
    expect(evaluateReview(s, ctx()).ready).toBe(false);
  });

  it('a coupon larger than the price is a field problem on its line', () => {
    const s = review();
    const line = s.lines[0] as { key: string };
    const e = evaluateReview(editLine(s, line.key, { coupon: '99.00' }), ctx());
    expect(e.lineIssues[line.key]?.coupon).toBe(true);
    expect(e.ready).toBe(false);
  });

  it('turning tax on top into prices with tax keeps the switch the person chose', () => {
    const e = evaluateReview({ ...review(), taxIncluded: true }, ctx());
    expect(e.totals?.taxIncluded).toBe(true);
    expect(e.check?.kind).toBe('mismatch');
  });
});

describe('saving and keeping the review', () => {
  it('saves codes, coupons, and the tax table in the split inputs', async () => {
    const id = await saveReceipt({
      state: review(),
      groupId: g.groupId,
      memberId: g.ana,
      baseCurrency: 'GBP',
      groupMemberIds: [g.ana, g.ben, g.chloe, g.dan],
      rate: null,
      photo: null,
    });
    const events = await outboxEvents();
    const created = events.find((e) => e.type === 'expense.created' && e.entity_id === id);
    const payload = ExpenseCreatedPayload.parse(created?.payload);
    if (payload.split.method !== 'item') throw new Error('not an item split');
    const { inputs } = payload.split;
    expect(inputs.tax).toBe(3274);
    expect(inputs.tax_included).toBe(false);
    expect(inputs.tax_groups).toEqual([
      { code: 'A', rate: '20', amount: 3274 },
      { code: 'Z', rate: '0', amount: 0 },
    ]);
    expect(inputs.items).toHaveLength(45);
    expect(inputs.items.filter((i) => i.tax_code === 'A')).toHaveLength(14);
    expect(inputs.items.filter((i) => i.coupon !== undefined)).toHaveLength(11);
    expect(inputs.items.find((i) => i.coupon === 450)?.price).toBe(449);
    expect(payload.amount).toBe(45475);
    // The saved state folds: every line is open, the receipt does not count yet.
    const state = await loadState(g.groupId);
    expect(state.expenses[id]?.data.split.method).toBe('item');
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
    expect(back?.lines.every((l) => l.taxCode === '' && l.coupon === '')).toBe(true);
  });
});
