import type { ScanDraft, ScanDraftItem } from '@balance/schema';
import { normalizeTaxRate } from '../tax';
import type { CompareField, CompareRow, CompareTotalsField } from './types';

/*
 * Alignment of two lists of lines (a weighted longest common subsequence). A pair of lines scores
 * from four signals, never from the name alone: the price in minor units, a name similarity that
 * tolerates OCR noise, the tax code, and whether a coupon is present. Order counts, so two
 * identical lines of a receipt pair in order. Scores are in quarters, so all maths is integer.
 */

/** Lowest pair score (in quarters) that counts as the same line. */
const MATCH_MIN = 8;

function nameKey(text: string): string {
  return text
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(
        (prev[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
        (prev[j] ?? 0) + 1,
        (cur[j - 1] ?? 0) + 1,
      );
    }
    prev = cur;
  }
  return prev[b.length] ?? 0;
}

/** 0 to 1, how alike two names are. Two empty names are neutral. */
export function nameSimilarity(a: string, b: string): number {
  const ka = nameKey(a);
  const kb = nameKey(b);
  const long = Math.max(ka.length, kb.length);
  if (long === 0) return 0.5;
  return 1 - distance(ka, kb) / long;
}

const couponOf = (i: ScanDraftItem): number => i.coupon_minor ?? 0;

/** Score of a pair of lines, in quarters. */
export function pairScore(a: ScanDraftItem, b: ScanDraftItem): number {
  let s = a.line_minor === b.line_minor ? 12 : 0;
  const r = nameSimilarity(a.name, b.name);
  s += r >= 0.8 ? 8 : r >= 0.5 ? 4 : r < 0.3 ? -4 : 0;
  if (a.tax_code !== undefined && b.tax_code !== undefined) {
    s += a.tax_code === b.tax_code ? 2 : -2;
  }
  s += couponOf(a) > 0 === couponOf(b) > 0 ? 1 : -2;
  return s;
}

/** The fields in which two lines of one pair differ. */
export function differingFields(a: ScanDraftItem, b: ScanDraftItem): CompareField[] {
  const out: CompareField[] = [];
  if (nameKey(a.name) !== nameKey(b.name)) out.push('name');
  if (a.line_minor !== b.line_minor) out.push('price');
  if (a.quantity !== b.quantity) out.push('quantity');
  if ((a.tax_code ?? null) !== (b.tax_code ?? null)) out.push('tax_code');
  if (couponOf(a) !== couponOf(b)) out.push('coupon');
  return out;
}

/** Aligns the lines of two drafts in receipt order. */
export function alignLines(
  as: readonly ScanDraftItem[],
  bs: readonly ScanDraftItem[],
): CompareRow[] {
  const n = as.length;
  const m = bs.length;
  const score = (i: number, j: number): number =>
    pairScore(as[i] as ScanDraftItem, bs[j] as ScanDraftItem);
  const w = m + 1;
  // best[i * w + j]: best total score of the first i lines of A against the first j of B.
  const best = new Int32Array((n + 1) * w);
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const s = score(i - 1, j - 1);
      const diag = s >= MATCH_MIN ? (best[(i - 1) * w + j - 1] ?? 0) + s : -1;
      best[i * w + j] = Math.max(diag, best[(i - 1) * w + j] ?? 0, best[i * w + j - 1] ?? 0);
    }
  }
  const reversed: { a: number | null; b: number | null }[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const here = best[i * w + j] ?? 0;
    if (i > 0 && j > 0) {
      const s = score(i - 1, j - 1);
      if (s >= MATCH_MIN && here === (best[(i - 1) * w + j - 1] ?? 0) + s) {
        reversed.push({ a: i - 1, b: j - 1 });
        i -= 1;
        j -= 1;
        continue;
      }
    }
    if (i > 0 && (j === 0 || here === (best[(i - 1) * w + j] ?? 0))) {
      reversed.push({ a: i - 1, b: null });
      i -= 1;
    } else {
      reversed.push({ a: null, b: j - 1 });
      j -= 1;
    }
  }
  const path = reversed.reverse();
  // Inside a run of unpaired lines, the lines of A come first.
  const ordered: typeof path = [];
  let run: typeof path = [];
  const flush = () => {
    ordered.push(...run.filter((p) => p.a !== null), ...run.filter((p) => p.a === null));
    run = [];
  };
  for (const p of path) {
    if (p.a !== null && p.b !== null) {
      flush();
      ordered.push(p);
    } else run.push(p);
  }
  flush();
  return ordered.map((p): CompareRow => {
    const a = p.a === null ? null : (as[p.a] as ScanDraftItem);
    const b = p.b === null ? null : (bs[p.b] as ScanDraftItem);
    if (a !== null && b !== null) {
      const fields = differingFields(a, b);
      return {
        id: `a${p.a}b${p.b}`,
        kind: fields.length === 0 ? 'equal' : 'different',
        a,
        b,
        aIndex: p.a,
        bIndex: p.b,
        fields,
      };
    }
    return a !== null
      ? { id: `a${p.a}`, kind: 'only_a', a, b: null, aIndex: p.a, bIndex: null, fields: [] }
      : { id: `b${p.b}`, kind: 'only_b', a: null, b, aIndex: null, bIndex: p.b, fields: [] };
  });
}

function groupsKey(d: ScanDraft): string {
  return JSON.stringify(
    [...(d.tax_groups ?? [])]
      .sort((x, y) => (x.code < y.code ? -1 : x.code > y.code ? 1 : 0))
      .map((g) => [
        g.code,
        normalizeTaxRate(g.rate ?? null) ?? g.rate ?? null,
        g.net_minor ?? null,
        g.tax_minor ?? null,
      ]),
  );
}

/** The parts of the totals block that differ between two drafts. */
export function differingTotals(a: ScanDraft, b: ScanDraft): CompareTotalsField[] {
  const out: CompareTotalsField[] = [];
  if (a.currency !== b.currency) out.push('currency');
  if (a.tax_minor !== b.tax_minor) out.push('tax');
  if ((a.tax_included === true) !== (b.tax_included === true)) out.push('tax_included');
  if ((a.service_minor ?? 0) !== (b.service_minor ?? 0)) out.push('service');
  if (a.tip_minor !== b.tip_minor) out.push('tip');
  if (a.discount_minor !== b.discount_minor) out.push('discount');
  if (a.total_minor !== b.total_minor) out.push('total');
  if (groupsKey(a) !== groupsKey(b)) out.push('tax_groups');
  if ((a.item_count ?? null) !== (b.item_count ?? null)) out.push('item_count');
  if ((a.savings_minor ?? null) !== (b.savings_minor ?? null)) out.push('savings');
  return out;
}
