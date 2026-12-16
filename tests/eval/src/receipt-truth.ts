/**
 * Scoring of the on-device receipt reader against a hand-made ground truth (a `*.truth.json` of
 * item data and the totals block, see packages/core/test/receipt/fixtures). Pure: the script in
 * receipt-photos.ts does the OCR.
 */
import type { LayoutCheck, LayoutLine, LayoutTotals } from '@balance/receipt-reader';

/** Similarity of a read line and a truth line needed for a match. */
export const TRUTH_MATCH_MIN = 2.5;

/** Letters and digits, upper case. */
function key(text: string): string {
  return text.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Edit distance of two short strings. */
function distance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_v, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0] ?? 0;
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const up = prev[j] ?? 0;
      prev[j] = Math.min(diag + (a[i - 1] === b[j - 1] ? 0 : 1), up + 1, (prev[j - 1] ?? 0) + 1);
      diag = up;
    }
  }
  return prev[b.length] ?? 0;
}

function oneDigitOff(a: number, b: number): boolean {
  const sa = String(Math.abs(a));
  const sb = String(Math.abs(b));
  if (sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i += 1) if (sa[i] !== sb[i]) diff += 1;
  return diff === 1;
}

/**
 * How alike a read line and a truth line are. A fixed copy of the first line similarity of the
 * page merge, so that a change of the merge does not change the score: a match needs
 * `TRUTH_MATCH_MIN`.
 */
export function truthSimilarity(a: LayoutLine, b: LayoutLine): number {
  if (a.lineMinor < 0 !== b.lineMinor < 0) return -4;
  let s = 0;
  const amounts = [a.lineMinor, ...(a.altLineMinor === null ? [] : [a.altLineMinor])];
  const others = [b.lineMinor, ...(b.altLineMinor === null ? [] : [b.altLineMinor])];
  if (amounts.some((x) => others.includes(x))) s += 2;
  else if (oneDigitOff(a.lineMinor, b.lineMinor)) s += 0.5;
  else s -= 3;
  if (a.itemNumber !== null && b.itemNumber !== null) {
    if (a.itemNumber === b.itemNumber) s += 2;
    else if (distance(a.itemNumber, b.itemNumber) <= 1) s += 1;
    else s -= 2;
  }
  const ka = key(a.name);
  const kb = key(b.name);
  if (ka.length >= 3 && kb.length >= 3) {
    const r = 1 - distance(ka, kb) / Math.max(ka.length, kb.length);
    if (r >= 0.8) s += 1.5;
    else if (r >= 0.6) s += 0.75;
    else if (r < 0.4) s -= 1.5;
  }
  if (a.taxCode !== null && b.taxCode !== null) s += a.taxCode === b.taxCode ? 0.25 : -0.25;
  return s;
}

/** One line of a truth file. */
export interface TruthLine {
  name: string;
  itemNumber: string | null;
  quantity: number;
  unitMinor: number | null;
  lineMinor: number;
  taxCode: string | null;
  discountOf?: number | null;
}

/** A truth file. */
export interface ReceiptTruth {
  currency: string;
  lines: TruthLine[];
  totals: {
    totalMinor: number | null;
    totalExclMinor: number | null;
    taxMinor: number | null;
    itemsSold: number | null;
    savingsMinor: number | null;
    couponCount: number | null;
    pricesIncludeTax: boolean | null;
    taxGroups: { code: string; netMinor: number; taxMinor: number }[];
  };
}

/** How the lines of one reading compare with the truth. */
export interface LineScore {
  /** Lines the reader gave. */
  read: number;
  /** Truth lines it should have seen: all of them, or the span the page covers. */
  expected: number;
  /** Read lines matched to a truth line. */
  found: number;
  /** Matched lines with the name, the line amount, the item number, the code exactly right. */
  names: number;
  prices: number;
  numbers: number;
  codes: number;
  /** Matched coupons linked to the right item (only when the item was matched too). */
  coupons: number;
  couponsExpected: number;
  /** Read lines with no truth line: noise, or a line read twice. */
  extra: number;
}

/** Letters and digits of a name, upper case. */
export function nameKey(text: string): string {
  return text.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function asLine(t: TruthLine, index: number): LayoutLine {
  return {
    name: t.name,
    itemNumber: t.itemNumber,
    quantity: t.quantity,
    unitMinor: t.unitMinor,
    lineMinor: t.lineMinor,
    altLineMinor: null,
    taxCode: t.taxCode,
    discountOf: t.discountOf ?? null,
    confidence: null,
    sourceLines: [index],
    page: 0,
    doubtful: false,
  };
}

/**
 * Best monotonic matching of read lines to truth lines (a longest common subsequence where a
 * pair counts only when the lines are alike). Returns, for each read line, its truth index or -1.
 */
export function alignToTruth(read: readonly LayoutLine[], truth: readonly TruthLine[]): number[] {
  const t = truth.map(asLine);
  const n = read.length;
  const m = t.length;
  const score: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const s = truthSimilarity(read[i - 1] as LayoutLine, t[j - 1] as LayoutLine);
      const row = score[i] as number[];
      const up = score[i - 1] as number[];
      let best = Math.max(up[j] ?? 0, row[j - 1] ?? 0);
      if (s >= TRUTH_MATCH_MIN) best = Math.max(best, (up[j - 1] ?? 0) + s);
      row[j] = best;
    }
  }
  const out = new Array<number>(n).fill(-1);
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const here = (score[i] as number[])[j] ?? 0;
    if (here === ((score[i - 1] as number[])[j] ?? 0)) i -= 1;
    else if (here === ((score[i] as number[])[j - 1] ?? 0)) j -= 1;
    else {
      out[i - 1] = j - 1;
      i -= 1;
      j -= 1;
    }
  }
  return out;
}

/**
 * Scores read lines against the truth. With `span`, the expected count is the truth lines from
 * the first to the last matched one (what one photo shows); else all truth lines.
 */
export function scoreLines(
  read: readonly LayoutLine[],
  truth: readonly TruthLine[],
  span = false,
): LineScore {
  const map = alignToTruth(read, truth);
  const matched = map.filter((x) => x >= 0);
  const first = matched.length > 0 ? Math.min(...matched) : 0;
  const last = matched.length > 0 ? Math.max(...matched) : -1;
  const inSpan = (k: number): boolean => !span || (k >= first && k <= last);
  const score: LineScore = {
    read: read.length,
    expected: span ? Math.max(0, last - first + 1) : truth.length,
    found: matched.length,
    names: 0,
    prices: 0,
    numbers: 0,
    codes: 0,
    coupons: 0,
    couponsExpected: truth.filter((l, k) => l.lineMinor < 0 && inSpan(k)).length,
    extra: map.filter((x) => x < 0).length,
  };
  read.forEach((line, i) => {
    const k = map[i] ?? -1;
    const t = truth[k];
    if (t === undefined) return;
    if (nameKey(line.name) === nameKey(t.name)) score.names += 1;
    if (line.lineMinor === t.lineMinor) score.prices += 1;
    if (line.itemNumber === t.itemNumber) score.numbers += 1;
    if (line.taxCode === t.taxCode) score.codes += 1;
    if (t.lineMinor < 0 && line.discountOf !== null) {
      if (map[line.discountOf] === (t.discountOf ?? -2)) score.coupons += 1;
    }
  });
  return score;
}

/** Which totals were read right. */
export function scoreTotals(
  totals: LayoutTotals,
  truth: ReceiptTruth['totals'],
): Record<string, boolean> {
  const groups = truth.taxGroups.every((g) =>
    totals.taxGroups.some(
      (x) => x.code === g.code && x.netMinor === g.netMinor && x.taxMinor === g.taxMinor,
    ),
  );
  return {
    total: totals.totalMinor === truth.totalMinor,
    totalExcl: totals.totalExclMinor === truth.totalExclMinor,
    tax: totals.taxMinor === truth.taxMinor,
    itemsSold: totals.itemsSold === truth.itemsSold,
    savings: totals.savingsMinor === truth.savingsMinor,
    coupons: totals.couponCount === truth.couponCount,
    taxTable: groups,
  };
}

/** One row of the report table. */
export function formatScore(label: string, s: LineScore): string {
  const pct = (n: number, d: number): string => (d === 0 ? '-' : `${Math.round((n * 100) / d)}%`);
  return [
    label.padEnd(10),
    `read ${String(s.read).padStart(3)}`,
    `found ${s.found}/${s.expected} (${pct(s.found, s.expected)})`,
    `names ${s.names}/${s.found}`,
    `prices ${s.prices}/${s.found}`,
    `numbers ${s.numbers}/${s.found}`,
    `codes ${s.codes}/${s.found}`,
    `coupons ${s.coupons}/${s.couponsExpected}`,
    `extra ${s.extra}`,
  ].join('  ');
}

/** The checks as one line: `items_sold ok, total 42201!=41201, ...`. */
export function formatChecks(checks: readonly LayoutCheck[]): string {
  return checks
    .map((c) => {
      const name = c.taxCode === undefined ? c.name : `${c.name}:${c.taxCode}`;
      return c.ok ? `${name} ok` : `${name} ${c.actual}!=${c.expected}`;
    })
    .join(', ');
}

/** The line scores as cells of a markdown table: found, names, prices, codes, coupons, extra. */
export function formatRow(s: LineScore): string {
  return [
    `${s.found}/${s.expected}`,
    String(s.names),
    String(s.prices),
    String(s.numbers),
    String(s.codes),
    `${s.coupons}/${s.couponsExpected}`,
    String(s.extra),
  ].join(' | ');
}
