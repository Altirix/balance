import { describe, expect, it } from 'vitest';
import {
  formatTable,
  matchItems,
  median,
  normalizeName,
  scoreReceipt,
  summarize,
  type ReceiptOutcome,
  type ScoredDraft,
} from '../src/score';

const draft = (patch: Partial<ScoredDraft> = {}): ScoredDraft => ({
  currency: 'EUR',
  items: [
    { name: 'Milk 1L', quantity: 1, unit_minor: null, line_minor: 119 },
    { name: 'Bread', quantity: 1, unit_minor: null, line_minor: 245 },
  ],
  tax_minor: 47,
  tip_minor: 0,
  discount_minor: 0,
  total_minor: 411,
  ...patch,
});

describe('normalizeName', () => {
  it('ignores case, accents, and punctuation', () => {
    expect(normalizeName('  Crème   Brûlée! ')).toBe('creme brulee');
    expect(normalizeName('MILK-1L')).toBe('milk 1l');
    expect(normalizeName('')).toBe('');
  });
});

describe('matchItems', () => {
  it('counts pairs by name and amount, then by amount only', () => {
    const want = draft().items;
    expect(matchItems(want, want)).toEqual({ exact: 2, price: 2 });
    const renamed = [
      { name: 'milk 1 l', quantity: 1, unit_minor: null, line_minor: 119 },
      { name: 'Loaf', quantity: 1, unit_minor: null, line_minor: 245 },
    ];
    // "milk 1 l" is not "milk 1l", so no pair is exact. Both amounts still match.
    expect(matchItems(want, renamed)).toEqual({ exact: 0, price: 2 });
    expect(matchItems(want, [])).toEqual({ exact: 0, price: 0 });
    expect(matchItems([], want)).toEqual({ exact: 0, price: 0 });
  });

  it('uses each actual item once', () => {
    const want = [
      { name: 'Tea', quantity: 1, unit_minor: null, line_minor: 200 },
      { name: 'Tea', quantity: 1, unit_minor: null, line_minor: 200 },
    ];
    const got = [{ name: 'Tea', quantity: 1, unit_minor: null, line_minor: 200 }];
    expect(matchItems(want, got)).toEqual({ exact: 1, price: 1 });
  });

  it('prefers the pair of name and amount over an earlier pair by amount', () => {
    const want = [
      { name: 'A', quantity: 1, unit_minor: null, line_minor: 100 },
      { name: 'B', quantity: 1, unit_minor: null, line_minor: 100 },
    ];
    const got = [
      { name: 'B', quantity: 1, unit_minor: null, line_minor: 100 },
      { name: 'A', quantity: 1, unit_minor: null, line_minor: 100 },
    ];
    expect(matchItems(want, got)).toEqual({ exact: 2, price: 2 });
  });
});

describe('scoreReceipt', () => {
  it('scores a perfect draft', () => {
    expect(scoreReceipt(draft(), draft())).toEqual({
      itemsExpected: 2,
      itemsActual: 2,
      itemsExact: 2,
      itemsPrice: 2,
      currency: true,
      tax: true,
      tip: true,
      discount: true,
      total: true,
    });
  });

  it('marks each wrong field on its own', () => {
    const s = scoreReceipt(
      draft(),
      draft({ currency: 'USD', tax_minor: 48, tip_minor: 1, discount_minor: 5, total_minor: null }),
    );
    expect(s).toMatchObject({
      currency: false,
      tax: false,
      tip: false,
      discount: false,
      total: false,
      itemsExact: 2,
    });
  });

  it('counts a missed and an invented item', () => {
    const s = scoreReceipt(
      draft(),
      draft({
        items: [
          { name: 'Milk 1L', quantity: 1, unit_minor: null, line_minor: 119 },
          { name: 'Ghost', quantity: 1, unit_minor: null, line_minor: 9 },
        ],
      }),
    );
    expect(s).toMatchObject({ itemsExpected: 2, itemsActual: 2, itemsExact: 1, itemsPrice: 1 });
  });
});

describe('median', () => {
  it('reads the middle of a list', () => {
    expect(median([])).toBe(0);
    expect(median([5])).toBe(5);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});

describe('summarize', () => {
  const ok = (name: string, patch: Partial<ScoredDraft>, millis = 2000): ReceiptOutcome => ({
    name,
    ok: true,
    score: scoreReceipt(draft(), draft(patch)),
    millis,
    warnings: 0,
  });
  const failed = (name: string, millis = 1000): ReceiptOutcome => ({
    name,
    ok: false,
    reason: 'bad_output',
    millis,
  });
  const expected = new Map([
    ['a', 2],
    ['b', 2],
    ['c', 2],
    ['d', 2],
  ]);

  it('gives ratios per field over all receipts', () => {
    const s = summarize(
      'model-x',
      [ok('a', {}), ok('b', { tax_minor: 0 }), ok('c', { total_minor: 1 }), failed('d')],
      expected,
    );
    expect(s.model).toBe('model-x');
    expect(s.receipts).toBe(4);
    expect(s.failed).toBe(1);
    expect(s.successRate).toBe(0.75);
    // A failed receipt counts as wrong in every field.
    expect(s.tax).toBe(0.5); // a and c
    expect(s.total).toBe(0.5); // a and b
    expect(s.tip).toBe(0.75);
    expect(s.currency).toBe(0.75);
    // Items: 6 pairs of 2 on three drafts, over 4+4 each, plus 2 expected items of the failure.
    expect(s.itemsExact).toBeCloseTo((2 * 6) / (4 * 3 + 2), 10);
    expect(s.medianSeconds).toBe(2);
  });

  it('cannot look good by failing: all failed is zero', () => {
    const s = summarize('m', [failed('a'), failed('b')], expected);
    expect(s.successRate).toBe(0);
    expect(s.itemsExact).toBe(0);
    expect(s.total).toBe(0);
  });

  it('handles no receipts without a division by zero', () => {
    const s = summarize('m', [], new Map());
    expect(s).toMatchObject({
      receipts: 0,
      successRate: 0,
      itemsExact: 0,
      total: 0,
      medianSeconds: 0,
    });
  });
});

describe('formatTable', () => {
  it('prints one row for each model with percentages', () => {
    const rows = [
      summarize(
        'qwen2.5vl:7b',
        [{ name: 'a', ok: true, score: scoreReceipt(draft(), draft()), millis: 1500, warnings: 0 }],
        new Map([['a', 2]]),
      ),
      summarize('other', [], new Map()),
    ];
    const text = formatTable(rows);
    const lines = text.split('\n');
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain('model');
    expect(lines[0]).toContain('total');
    expect(lines[2]).toContain('qwen2.5vl:7b');
    expect(lines[2]).toContain('100%');
    expect(lines[2]).toContain('1.5');
    expect(lines[3]).toContain('other');
    // The columns line up.
    expect(new Set(lines.filter((l) => l.includes('|')).map((l) => l.length)).size).toBe(1);
  });
});
