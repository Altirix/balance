import { currencyExponent } from '../../money/currency';
import { checkReceiptLayout, formatMinor, type LayoutCheckOptions } from './checks';
import type {
  MergedReceipt,
  ReceiptLayoutPage,
  ReceiptLayoutWarning,
  LayoutLine,
  LayoutSeam,
  LayoutTotals,
  LayoutTaxGroup,
} from './layout-types';

/*
 * Merge of several photos of one long receipt (04 Algorithms section 3.10). The photos are
 * joined as text, not as pictures: the lines of each photo are aligned with the lines of the
 * others, and a run of lines that two photos share is one overlap. The photos may come in any
 * order. Lines that two photos share are kept once.
 *
 * One matching line is no proof of an overlap: a receipt may list the same item many times. The
 * alignment of a photo's last lines with another photo's first lines must hold a run of lines,
 * and when more than one alignment fits, the one that agrees with the printed count and total
 * wins. Two neighbouring photos with no shared run give a warning, never a guess.
 *
 * Pure. Bounded: a page has at most a few hundred lines, and the order search tries every order
 * only for at most `MAX_ORDER_PAGES` photos (a greedy chain past that).
 */

/** Similarity of two lines needed for a match. */
export const LINE_MATCH_MIN = 2.5;
/** Penalty of a line that one photo has inside an overlap and the other has not. */
const GAP = 1.5;
/** Penalty of a line cut at the edge of a photo. */
const EDGE = 0.5;
/** Lines at the bottom of the upper photo that may be cut off (unmatched) at its edge. */
const EDGE_ROWS = 5;
/** Fewest matched lines of an overlap. */
const MIN_MATCHED = 2;
/** Lowest score of an overlap. */
const MIN_SCORE = 6;
/** Alternative overlaps of one seam that the checks try. */
const MAX_ALTERNATIVES = 2;
/** An alternative within this score of the best one is tried. */
const ALTERNATIVE_MARGIN = 4;
/** Most combinations of seam alternatives tried. */
const MAX_COMBINATIONS = 32;
/** Every order is tried up to this many photos with lines. */
const MAX_ORDER_PAGES = 8;
/** Most characters that the edge of a photo cuts off a name. */
const NAME_CUT_CHARS = 5;
/** Score bonus of an order that ends with the photo of the totals. */
const END_BONUS = 5;

/** Letters and digits of a name, upper case. */
export function key(text: string): string {
  let out = '';
  for (const ch of text.toUpperCase()) {
    if ((ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9')) out += ch;
  }
  return out;
}

/** Edit distance, bounded by the short strings of a receipt. */
export function distance(a: string, b: string): number {
  if (a === b) return 0;
  const prev = new Array<number>(b.length + 1);
  const cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const sub = (prev[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1);
      cur[j] = Math.min(sub, (prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1);
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = cur[j] ?? 0;
  }
  return prev[b.length] ?? 0;
}

/** Fewest edits that turn `short` into some part of `long` (a semi-global edit distance). */
function partDistance(short: string, long: string): number {
  const prev = new Array<number>(long.length + 1).fill(0);
  const cur = new Array<number>(long.length + 1).fill(0);
  for (let i = 1; i <= short.length; i += 1) {
    cur[0] = i;
    for (let j = 1; j <= long.length; j += 1) {
      const sub = (prev[j - 1] ?? 0) + (short[i - 1] === long[j - 1] ? 0 : 1);
      cur[j] = Math.min(sub, (prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1);
    }
    for (let j = 0; j <= long.length; j += 1) prev[j] = cur[j] ?? 0;
  }
  let best = short.length;
  for (let j = 0; j <= long.length; j += 1) best = Math.min(best, prev[j] ?? best);
  return best;
}

/** A name part this long or longer may stand for the whole name (noise or a cut at the edge). */
const NAME_PART_MIN = 6;

/** 0 to 1: how alike two names are. A name read with noise around it is like the clean one. */
export function nameRatio(a: string, b: string): number {
  const ka = key(a);
  const kb = key(b);
  const long = Math.max(ka.length, kb.length);
  if (long === 0) return 0;
  const whole = 1 - distance(ka, kb) / long;
  const [s, l] = ka.length <= kb.length ? [ka, kb] : [kb, ka];
  if (s.length < NAME_PART_MIN) return whole;
  return Math.max(whole, 0.9 - partDistance(s, l) / s.length);
}

/** True when two amounts differ in one character (an OCR misread of one digit). */
function oneDigitOff(a: number, b: number): boolean {
  const sa = String(Math.abs(a));
  const sb = String(Math.abs(b));
  if (sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i += 1) if (sa[i] !== sb[i]) diff += 1;
  return diff === 1;
}

/** The readings of the amount of a line: the amount, its second reading, quantity times unit. */
export function amountReadings(line: LayoutLine): number[] {
  const out = [line.lineMinor];
  if (line.altLineMinor !== null) out.push(line.altLineMinor);
  if (line.unitMinor !== null) {
    const product = line.unitMinor * line.quantity * (line.lineMinor < 0 ? -1 : 1);
    if (!out.includes(product)) out.push(product);
  }
  return out;
}

/** True when two amounts differ by one digit read wrong, added, or lost. */
function nearAmount(a: number, b: number): boolean {
  return oneDigitOff(a, b) || distance(String(Math.abs(a)), String(Math.abs(b))) <= 1;
}

/** Similarity of two lines from two photos. A match needs `LINE_MATCH_MIN`. */
export function lineSimilarity(a: LayoutLine, b: LayoutLine): number {
  if (a.lineMinor < 0 !== b.lineMinor < 0) return -4;
  // Each field adds its evidence. A field that agrees is strong evidence of the same line; a
  // field that differs is weaker evidence against, since OCR misreads one field in several.
  let s = 0;
  const amounts = amountReadings(a);
  const others = amountReadings(b);
  if (amounts.some((x) => others.includes(x))) s += 2;
  else if (amounts.some((x) => others.some((y) => nearAmount(x, y)))) s += 0.5;
  else s -= 2;
  if (a.itemNumber !== null && b.itemNumber !== null) {
    const d = distance(a.itemNumber, b.itemNumber);
    const long = Math.max(a.itemNumber.length, b.itemNumber.length);
    if (d === 0) s += 2;
    else if (d <= 1) s += 1;
    // Two digits misread in a long number: no evidence either way.
    else if (!(d === 2 && long >= 6)) s -= 1.5;
  }
  if (key(a.name).length >= 3 && key(b.name).length >= 3) {
    const r = nameRatio(a.name, b.name);
    if (r >= 0.8) s += 1.5;
    else if (r >= 0.6) s += 0.75;
    else if (r < 0.4) s -= 1;
  }
  if (a.taxCode !== null && b.taxCode !== null) s += a.taxCode === b.taxCode ? 0.25 : -0.25;
  return s;
}

/** One way that the bottom of photo P overlaps the top of photo Q. */
interface Overlap {
  readonly score: number;
  /** Matched line pairs (index in P, index in Q), top to bottom. */
  readonly pairs: readonly (readonly [number, number])[];
  /** Lines of P under the last match, cut at its edge (Q has them). */
  readonly pCut: number;
}

/**
 * The overlaps of the end of `p` with the start of `q`, best first. Semi-global alignment: the
 * lines of P above the overlap and of Q below it are free; inside it, a line that one photo has
 * and the other has not costs `GAP`.
 */
export function overlapsOf(p: readonly LayoutLine[], q: readonly LayoutLine[]): Overlap[] {
  const n = p.length;
  const m = q.length;
  if (n === 0 || m === 0) return [];
  const NEG = Number.NEGATIVE_INFINITY;
  // d[i][j]: best score of P[..i) (free start) against Q[..j). from: 0 diag, 1 up, 2 left, 3 start.
  const d: number[][] = [];
  const from: number[][] = [];
  const sim: number[][] = [];
  /** True when the path to the cell holds a match (the overlap has started). */
  const started: boolean[][] = [];
  for (let i = 0; i <= n; i += 1) {
    d.push(new Array<number>(m + 1).fill(NEG));
    from.push(new Array<number>(m + 1).fill(3));
    started.push(new Array<boolean>(m + 1).fill(false));
  }
  for (let i = 0; i < n; i += 1) {
    const row: number[] = [];
    for (let j = 0; j < m; j += 1) row.push(lineSimilarity(p[i] as LayoutLine, q[j] as LayoutLine));
    sim.push(row);
  }
  for (let i = 0; i <= n; i += 1) {
    (d[i] as number[])[0] = 0;
  }
  for (let j = 1; j <= m; j += 1) {
    (d[0] as number[])[j] = -EDGE * j;
    (from[0] as number[])[j] = 2;
  }
  for (let i = 1; i <= n; i += 1) {
    const di = d[i] as number[];
    const fi = from[i] as number[];
    const up = d[i - 1] as number[];
    for (let j = 1; j <= m; j += 1) {
      const s = (sim[i - 1] as number[])[j - 1] ?? NEG;
      let best = NEG;
      let way = 3;
      if (s >= LINE_MATCH_MIN && (up[j - 1] ?? NEG) > NEG) {
        best = (up[j - 1] ?? 0) + s;
        way = 0;
      }
      // A line of P not in Q: only inside the overlap (after the first match).
      const vUp = (up[j] ?? NEG) - GAP;
      if (vUp > best && (started[i - 1] as boolean[])[j] === true) {
        best = vUp;
        way = 1;
      }
      // A line of Q not in P: inside the overlap, or above it (cut at the top of Q).
      const inside = (started[i] as boolean[])[j - 1] === true;
      const vLeft = (di[j - 1] ?? NEG) - (inside ? GAP : EDGE);
      if (vLeft > best) {
        best = vLeft;
        way = 2;
      }
      di[j] = best;
      fi[j] = way;
      (started[i] as boolean[])[j] =
        way === 0 ||
        (way === 1 && (started[i - 1] as boolean[])[j] === true) ||
        (way === 2 && inside);
    }
  }
  const found: Overlap[] = [];
  const seen = new Set<string>();
  for (let i = n; i >= Math.max(1, n - EDGE_ROWS); i -= 1) {
    for (let j = 1; j <= m; j += 1) {
      if ((from[i] as number[])[j] !== 0) continue; // the overlap ends on a match
      const score = ((d[i] as number[])[j] ?? NEG) - EDGE * (n - i);
      if (score < MIN_SCORE) continue;
      const pairs: [number, number][] = [];
      let a = i;
      let b = j;
      while (a > 0 && b > 0) {
        const way = (from[a] as number[])[b];
        if (way === 0) {
          pairs.push([a - 1, b - 1]);
          a -= 1;
          b -= 1;
        } else if (way === 1) a -= 1;
        else if (way === 2) b -= 1;
        else break;
      }
      pairs.reverse();
      if (pairs.length < MIN_MATCHED) continue;
      const id = pairs.map(([x, y]) => `${x}:${y}`).join(',');
      if (seen.has(id)) continue;
      seen.add(id);
      found.push({ score, pairs, pCut: n - i });
    }
  }
  found.sort((x, y) => y.score - x.score || y.pairs.length - x.pairs.length);
  return found;
}

/** Best overlap score of P above Q, or 0. */
function bestScore(list: readonly Overlap[]): number {
  return list[0]?.score ?? 0;
}

/** The order of the photos with lines: the one with the most overlap, the totals last. */
function findOrder(
  ids: readonly number[],
  scores: ReadonlyMap<string, number>,
  pages: readonly ReceiptLayoutPage[],
): number[] {
  const score = (a: number, b: number): number => scores.get(`${a}>${b}`) ?? 0;
  const value = (order: readonly number[]): number => {
    let v = 0;
    for (let k = 1; k < order.length; k += 1)
      v += score(order[k - 1] as number, order[k] as number);
    const last = order[order.length - 1];
    if (last !== undefined && pages[last]?.hasEnd === true) v += END_BONUS;
    return v;
  };
  if (ids.length <= 1) return [...ids];
  if (ids.length <= MAX_ORDER_PAGES) {
    let best: number[] = [...ids];
    let bestValue = value(best);
    const perm = [...ids];
    const walk = (k: number): void => {
      if (k === perm.length) {
        const v = value(perm);
        if (v > bestValue) {
          bestValue = v;
          best = [...perm];
        }
        return;
      }
      for (let i = k; i < perm.length; i += 1) {
        [perm[k], perm[i]] = [perm[i] as number, perm[k] as number];
        walk(k + 1);
        [perm[k], perm[i]] = [perm[i] as number, perm[k] as number];
      }
    };
    walk(0);
    return best;
  }
  // Greedy: start with the photo that nothing overlaps from above, then the best next one.
  const left = new Set(ids);
  let start = ids[0] as number;
  let low = Number.POSITIVE_INFINITY;
  for (const b of ids) {
    let into = 0;
    for (const a of ids) if (a !== b) into = Math.max(into, score(a, b));
    if (into < low) {
      low = into;
      start = b;
    }
  }
  const order = [start];
  left.delete(start);
  while (left.size > 0) {
    const at = order[order.length - 1] as number;
    let next = [...left][0] as number;
    for (const b of left) if (score(at, b) > score(at, next)) next = b;
    order.push(next);
    left.delete(next);
  }
  return order;
}

/** The better of two readings of one line, with the other kept as the second reading. */
function combine(a: LayoutLine, b: LayoutLine): LayoutLine {
  const ca = a.confidence ?? 0;
  const cb = b.confidence ?? 0;
  const main = cb > ca ? b : a;
  const other = main === a ? b : a;
  const alt =
    main.lineMinor !== other.lineMinor
      ? other.lineMinor
      : (main.altLineMinor ?? other.altLineMinor);
  // A name cut at the edge of a photo is a little shorter: then the longer reading wins. A much
  // longer one holds noise around the name: then the shorter one wins.
  const km = key(main.name);
  const ko = key(other.name);
  let name = main.name;
  if (km === '') name = other.name;
  else if (ko !== '' && ko !== km && (ko.includes(km) || km.includes(ko))) {
    const [short, long] = ko.length < km.length ? [other.name, main.name] : [main.name, other.name];
    name = Math.abs(ko.length - km.length) <= NAME_CUT_CHARS ? long : short;
  }
  return {
    ...main,
    name,
    itemNumber: main.itemNumber ?? other.itemNumber,
    unitMinor: main.unitMinor ?? other.unitMinor,
    taxCode: main.taxCode ?? other.taxCode,
    altLineMinor: alt,
  };
}

/** The lines of the photos in an order, with one chosen overlap at each seam. */
function joinLines(
  order: readonly number[],
  pages: readonly ReceiptLayoutPage[],
  seams: readonly (Overlap | null)[],
): LayoutLine[] {
  const first = order[0];
  if (first === undefined) return [];
  let out: LayoutLine[] = (pages[first]?.lines ?? []).map((l) => ({ ...l, page: first }));
  /** Index in `out` of each line of the previous photo. */
  let where: number[] = out.map((_l, i) => i);
  for (let k = 1; k < order.length; k += 1) {
    const id = order[k] as number;
    const q = (pages[id]?.lines ?? []).map((l) => ({ ...l, page: id }));
    const overlap = seams[k - 1] ?? null;
    if (overlap === null) {
      const base = out.length;
      out = [...out, ...q];
      where = q.map((_l, i) => base + i);
      continue;
    }
    const pairs = overlap.pairs;
    const firstPair = pairs[0] as readonly [number, number];
    const lastPair = pairs[pairs.length - 1] as readonly [number, number];
    const startAt = where[firstPair[0]] ?? out.length;
    const next: LayoutLine[] = out.slice(0, startAt);
    const qIndex = new Array<number>(q.length).fill(-1);
    let pos = startAt;
    let qi = firstPair[1];
    for (const [pa, qa] of pairs) {
      const target = where[pa] ?? pos;
      // Lines of the upper photo inside the overlap that the lower one has not: doubtful.
      for (; pos < target; pos += 1) next.push({ ...(out[pos] as LayoutLine), doubtful: true });
      // Lines of the lower photo inside the overlap that the upper one has not: doubtful.
      for (; qi < qa; qi += 1) {
        qIndex[qi] = next.length;
        next.push({ ...(q[qi] as LayoutLine), doubtful: true });
      }
      qIndex[qa] = next.length;
      next.push(combine(out[target] as LayoutLine, q[qa] as LayoutLine));
      pos = target + 1;
      qi = qa + 1;
    }
    // Lines of the upper photo under the last match are cut at its edge: the lower photo has
    // them. Lines of the lower photo under the overlap are new.
    for (qi = lastPair[1] + 1; qi < q.length; qi += 1) {
      qIndex[qi] = next.length;
      next.push(q[qi] as LayoutLine);
    }
    // Lines of the lower photo above the overlap are copies of lines above: no place of their own.
    const top = qIndex[firstPair[1]] ?? 0;
    out = next;
    where = qIndex.map((x) => (x < 0 ? top : x));
  }
  return out;
}

/** Totals of the photos: for each field the value most photos read, the lower photo on a tie. */
function mergeTotals(order: readonly number[], pages: readonly ReceiptLayoutPage[]): LayoutTotals {
  const all = order
    .map((id) => pages[id]?.totals)
    .filter((t): t is LayoutTotals => t !== undefined);
  const pick = (get: (t: LayoutTotals) => number | null): number | null => {
    const counts = new Map<number, number>();
    let best: number | null = null;
    let bestCount = 0;
    for (const t of all) {
      const v = get(t);
      if (v === null) continue;
      const c = (counts.get(v) ?? 0) + 1;
      counts.set(v, c);
      if (c >= bestCount) {
        bestCount = c;
        best = v;
      }
    }
    return best;
  };
  let groupsFrom: readonly LayoutTaxGroup[] = [];
  for (const t of all) if (t.taxGroups.length >= groupsFrom.length) groupsFrom = t.taxGroups;
  const groups = groupsFrom.map((g) => {
    if (g.code === null) return g;
    const same = all.flatMap((t) => t.taxGroups.filter((x) => x.code === g.code));
    const field = (get: (x: LayoutTaxGroup) => number | null): number | null => {
      const own = get(g);
      if (own !== null) return own;
      for (const x of same) if (get(x) !== null) return get(x);
      return null;
    };
    return {
      code: g.code,
      rateBasisPoints: field((x) => x.rateBasisPoints),
      netMinor: field((x) => x.netMinor),
      taxMinor: field((x) => x.taxMinor),
      grossMinor: field((x) => x.grossMinor),
    };
  });
  return {
    totalMinor: pick((t) => t.totalMinor),
    totalExclMinor: pick((t) => t.totalExclMinor),
    taxMinor: pick((t) => t.taxMinor),
    paymentMinor: pick((t) => t.paymentMinor),
    itemsSold: pick((t) => t.itemsSold),
    savingsMinor: pick((t) => t.savingsMinor),
    couponCount: pick((t) => t.couponCount),
    taxGroups: groups,
  };
}

/** A line code must be on this many lines to name a code of the tax table. */
const TABLE_CODE_LINES = 2;

/**
 * Settles the totals block with its own numbers, and says so in warnings:
 *
 * - A code of the tax table that no line has, when the lines have exactly one code (on two lines
 *   or more) that the table has not, is that code: the table row was misread (`f` for `A`).
 * - No printed total (or one that the other numbers contradict), but the total before tax plus
 *   the tax is confirmed by the payment or by the tax table (its nets and its taxes add up to
 *   them): the total is that sum.
 *
 * Exported for the tests.
 */
export function settleTotals(
  totals: LayoutTotals,
  lines: readonly LayoutLine[],
  options: LayoutCheckOptions,
): { totals: LayoutTotals; warnings: ReceiptLayoutWarning[] } {
  const warnings: ReceiptLayoutWarning[] = [];
  let out = totals;
  const counts = new Map<string, number>();
  for (const l of lines) {
    if (l.taxCode !== null) counts.set(l.taxCode, (counts.get(l.taxCode) ?? 0) + 1);
  }
  const tableCodes = out.taxGroups.flatMap((g) => (g.code === null ? [] : [g.code]));
  const lonelyTable = tableCodes.filter((c) => !counts.has(c));
  const lonelyLines = [...counts.entries()]
    // A digit is a letter read wrong (`7` for `Z`), never a code of its own here.
    .filter(([c, n]) => n >= TABLE_CODE_LINES && !tableCodes.includes(c) && c >= 'A' && c <= 'Z')
    .map(([c]) => c);
  if (lonelyTable.length === 1 && lonelyLines.length === 1) {
    const from = lonelyTable[0] as string;
    const to = lonelyLines[0] as string;
    out = {
      ...out,
      taxGroups: out.taxGroups.map((g) => (g.code === from ? { ...g, code: to } : g)),
    };
    warnings.push({
      code: 'tax_table_code_repaired',
      message: `The tax table has a row with code ${from}, which no line has; the lines have code ${to}, which the table has not. The row is read as ${to}.`,
      taxCode: to,
    });
  }
  const { totalExclMinor: excl, taxMinor: tax, paymentMinor: paid, totalMinor: total } = out;
  if (excl !== null && tax !== null) {
    const sum = excl + tax;
    const groups = out.taxGroups;
    const tableNet = groups.reduce((n, g) => n + (g.netMinor ?? Number.NaN), 0);
    const tableTax = groups.reduce((n, g) => n + (g.taxMinor ?? Number.NaN), 0);
    const byTable = groups.length > 0 && tableNet === excl && tableTax === tax;
    const byPayment = paid === sum;
    if (total !== sum && (byPayment || (byTable && total === null))) {
      const exponent = currencyExponent(options.currency);
      out = { ...out, totalMinor: sum };
      warnings.push({
        code: 'total_derived',
        message: `${total === null ? 'No total was read' : `The total was read as ${formatMinor(total, exponent)}`}; the total before tax ${formatMinor(excl, exponent)} plus the tax ${formatMinor(tax, exponent)} is ${formatMinor(sum, exponent)}, which ${byPayment ? 'the payment' : 'the tax table'} confirms.`,
        expected: sum,
        ...(total === null ? {} : { actual: total, difference: sum - total }),
      });
    }
  }
  return { totals: out, warnings };
}

/**
 * Merges the pages that the layout reader read from several photos of one receipt, in any
 * order, into one list of lines and one totals block, then runs the checks. `pages` are in the
 * order the photos were taken; `order` in the result says which is where on the receipt.
 */
export function mergeReceiptPages(
  pages: readonly ReceiptLayoutPage[],
  options: LayoutCheckOptions,
): MergedReceipt {
  const warnings: ReceiptLayoutWarning[] = [];
  const withLines: number[] = [];
  const empty: number[] = [];
  pages.forEach((page, id) => {
    if (page.lines.length > 0) withLines.push(id);
    else empty.push(id);
  });
  const overlaps = new Map<string, Overlap[]>();
  const scores = new Map<string, number>();
  for (const a of withLines) {
    for (const b of withLines) {
      if (a === b) continue;
      const list = overlapsOf(pages[a]?.lines ?? [], pages[b]?.lines ?? []);
      overlaps.set(`${a}>${b}`, list);
      scores.set(`${a}>${b}`, bestScore(list));
    }
  }
  const lineOrder = findOrder(withLines, scores, pages);
  // Photos with no lines: the ones with totals go last, the others first.
  const order = [
    ...empty.filter((id) => !(pages[id]?.hasEnd ?? false)),
    ...lineOrder,
    ...empty.filter((id) => pages[id]?.hasEnd ?? false),
  ];
  for (const id of empty) {
    const t = pages[id]?.totals;
    const hasTotals =
      t !== undefined && (t.totalMinor !== null || t.taxGroups.length > 0 || t.itemsSold !== null);
    if (!hasTotals) {
      warnings.push({
        code: 'page_empty',
        message: `No line was read on photo ${id + 1}.`,
        pages: [id],
      });
    }
  }

  // Alternatives of each seam.
  const seamOptions: (Overlap | null)[][] = [];
  const seamInfo: LayoutSeam[] = [];
  for (let k = 1; k < lineOrder.length; k += 1) {
    const a = lineOrder[k - 1] as number;
    const b = lineOrder[k] as number;
    const list = overlaps.get(`${a}>${b}`) ?? [];
    if (list.length === 0) {
      seamOptions.push([null]);
      seamInfo.push({ above: a, below: b, matched: 0, score: 0 });
      warnings.push({
        code: 'pages_not_overlapping',
        message: `Photos may not overlap between photo ${a + 1} and photo ${b + 1}: lines may be missing between them.`,
        pages: [a, b],
      });
      continue;
    }
    const top = list[0] as Overlap;
    const alts = list
      .filter((o) => top.score - o.score <= ALTERNATIVE_MARGIN)
      .filter(
        (o, i, all) =>
          all.findIndex((x) => x.pairs.length === o.pairs.length && x.pCut === o.pCut) === i,
      )
      .slice(0, MAX_ALTERNATIVES);
    seamOptions.push(alts);
    seamInfo.push({ above: a, below: b, matched: top.pairs.length, score: top.score });
  }

  const settled = settleTotals(
    mergeTotals(order, pages),
    pages.flatMap((p) => p.lines),
    options,
  );
  const totals = settled.totals;
  warnings.push(...settled.warnings);
  // Try the combinations of seam alternatives; keep the one the checks like best.
  let best: {
    result: ReturnType<typeof checkReceiptLayout>;
    ok: number;
    score: number;
    pick: number[];
  } | null = null;
  const combos: number[][] = [[]];
  for (const opts of seamOptions) {
    const nextCombos: number[][] = [];
    for (const c of combos) {
      for (let x = 0; x < opts.length; x += 1) {
        if (nextCombos.length < MAX_COMBINATIONS) nextCombos.push([...c, x]);
      }
    }
    combos.splice(0, combos.length, ...nextCombos);
  }
  for (const pick of combos) {
    const chosen = pick.map((x, k) => seamOptions[k]?.[x] ?? null);
    const lines = joinLines(lineOrder, pages, chosen);
    const result = checkReceiptLayout(lines, totals, options);
    const ok = result.checks.filter((c) => c.ok).length;
    const score = chosen.reduce((n, o) => n + (o?.score ?? 0), 0);
    if (best === null || ok > best.ok || (ok === best.ok && score > best.score)) {
      best = { result, ok, score, pick };
    }
  }
  const final = best ?? {
    result: checkReceiptLayout([], totals, options),
    ok: 0,
    score: 0,
    pick: [],
  };
  final.pick.forEach((x, k) => {
    const opts = seamOptions[k] ?? [];
    if (opts.length > 1) {
      const info = seamInfo[k] as LayoutSeam;
      const chosen = opts[x];
      seamInfo[k] = { ...info, matched: chosen?.pairs.length ?? 0, score: chosen?.score ?? 0 };
      warnings.push({
        code: 'seam_ambiguous',
        message: `Photos ${info.above + 1} and ${info.below + 1} overlap in more than one way (the same items repeat); the overlap of ${chosen?.pairs.length ?? 0} lines agrees best with the printed totals. Check the lines there.`,
        pages: [info.above, info.below],
      });
    }
  });
  return {
    ...final.result,
    warnings: [...warnings, ...final.result.warnings],
    totals,
    order,
    seams: seamInfo,
  };
}
