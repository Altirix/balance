import type { ScanDraft } from '@balance/schema';

/*
 * Scoring of a scan draft against the expected draft (M5-10). Pure functions: no I/O, no clock.
 * The evaluation script prints these numbers per model, so the operator can choose a model for
 * the GPU at hand (decision O10). The numbers are ratios from 0 to 1. They are not money.
 */

/** What the scorer reads of a draft. A `ScanDraft` fits. */
export type ScoredDraft = Pick<
  ScanDraft,
  'currency' | 'items' | 'tax_minor' | 'tip_minor' | 'discount_minor' | 'total_minor'
>;

/** The score of one receipt. */
export interface ReceiptScore {
  itemsExpected: number;
  itemsActual: number;
  /** Items with the same name (after cleaning) and the same line amount. */
  itemsExact: number;
  /** Items with the same line amount, whatever the name. Includes the exact ones. */
  itemsPrice: number;
  currency: boolean;
  tax: boolean;
  tip: boolean;
  discount: boolean;
  total: boolean;
}

/** Name in a form that survives case, accents, spacing, and punctuation of an OCR read. */
export function normalizeName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Matches items one to one: a pair with the same name and amount first, then a pair with the same
 * amount. Returns the counts of the two kinds of pair. Greedy, which is exact here: a pair that
 * matches by name and amount is never better used another way.
 */
export function matchItems(
  expected: ScoredDraft['items'],
  actual: ScoredDraft['items'],
): { exact: number; price: number } {
  const taken = new Set<number>();
  const left: number[] = [];
  let exact = 0;
  expected.forEach((want, i) => {
    const at = actual.findIndex(
      (got, j) =>
        !taken.has(j) &&
        got.line_minor === want.line_minor &&
        normalizeName(got.name) === normalizeName(want.name),
    );
    if (at >= 0) {
      taken.add(at);
      exact += 1;
    } else left.push(i);
  });
  let price = exact;
  for (const i of left) {
    const want = expected[i];
    const at = actual.findIndex((got, j) => !taken.has(j) && got.line_minor === want?.line_minor);
    if (at >= 0) {
      taken.add(at);
      price += 1;
    }
  }
  return { exact, price };
}

/** Scores one actual draft against the expected one. */
export function scoreReceipt(expected: ScoredDraft, actual: ScoredDraft): ReceiptScore {
  const matched = matchItems(expected.items, actual.items);
  return {
    itemsExpected: expected.items.length,
    itemsActual: actual.items.length,
    itemsExact: matched.exact,
    itemsPrice: matched.price,
    currency: expected.currency === actual.currency,
    tax: expected.tax_minor === actual.tax_minor,
    tip: expected.tip_minor === actual.tip_minor,
    discount: expected.discount_minor === actual.discount_minor,
    total: expected.total_minor === actual.total_minor,
  };
}

/** The outcome of one receipt: a score, or a failure code (no draft came back). */
export type ReceiptOutcome =
  | { name: string; ok: true; score: ReceiptScore; millis: number; warnings: number }
  | { name: string; ok: false; reason: string; millis: number };

/** The summary of one model over all receipts. Ratios are from 0 to 1. */
export interface ModelSummary {
  model: string;
  receipts: number;
  failed: number;
  /** Share of receipts that gave a draft. */
  successRate: number;
  /** Dice score of items by name and amount: 2 times pairs over (expected plus actual items). */
  itemsExact: number;
  /** The same, by amount only. */
  itemsPrice: number;
  /** Shares of receipts where the field is exactly right. A failed receipt counts as wrong. */
  currency: number;
  tax: number;
  tip: number;
  discount: number;
  total: number;
  /** Median seconds for a receipt. */
  medianSeconds: number;
}

const ratio = (part: number, whole: number): number => (whole === 0 ? 0 : part / whole);

/** Median of numbers. 0 for none. */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/**
 * Sums the outcomes of one model. A failed receipt counts as wrong for every field and adds its
 * expected items to the item score with no actual item, so a model that fails often cannot look
 * good. `expectedItems` gives the expected item count of a failed receipt, by name.
 */
export function summarize(
  model: string,
  outcomes: readonly ReceiptOutcome[],
  expectedItems: ReadonlyMap<string, number>,
): ModelSummary {
  const field = (pick: (s: ReceiptScore) => boolean): number =>
    ratio(outcomes.filter((o) => o.ok && pick(o.score)).length, outcomes.length);
  let pairsExact = 0;
  let pairsPrice = 0;
  let itemTotal = 0;
  for (const o of outcomes) {
    if (o.ok) {
      pairsExact += o.score.itemsExact;
      pairsPrice += o.score.itemsPrice;
      itemTotal += o.score.itemsExpected + o.score.itemsActual;
    } else itemTotal += expectedItems.get(o.name) ?? 0;
  }
  return {
    model,
    receipts: outcomes.length,
    failed: outcomes.filter((o) => !o.ok).length,
    successRate: ratio(outcomes.filter((o) => o.ok).length, outcomes.length),
    itemsExact: ratio(2 * pairsExact, itemTotal),
    itemsPrice: ratio(2 * pairsPrice, itemTotal),
    currency: field((s) => s.currency),
    tax: field((s) => s.tax),
    tip: field((s) => s.tip),
    discount: field((s) => s.discount),
    total: field((s) => s.total),
    medianSeconds: median(outcomes.map((o) => o.millis / 1000)),
  };
}

const percent = (value: number): string => `${(value * 100).toFixed(0)}%`;

/** The summaries as a text table, one row for each model. */
export function formatTable(summaries: readonly ModelSummary[]): string {
  const head = [
    'model',
    'receipts',
    'failed',
    'items (name+price)',
    'items (price)',
    'tax',
    'tip',
    'discount',
    'total',
    'currency',
    'median s',
  ];
  const rows = summaries.map((s) => [
    s.model,
    String(s.receipts),
    String(s.failed),
    percent(s.itemsExact),
    percent(s.itemsPrice),
    percent(s.tax),
    percent(s.tip),
    percent(s.discount),
    percent(s.total),
    percent(s.currency),
    s.medianSeconds.toFixed(1),
  ]);
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)));
  const line = (cells: string[]): string =>
    cells.map((c, i) => c.padEnd(widths[i] ?? 0)).join(' | ');
  return [
    line(head),
    widths.map((w) => '-'.repeat(w)).join('-+-'),
    ...rows.map((r) => line(r)),
  ].join('\n');
}
