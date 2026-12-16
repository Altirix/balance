import { formatDecimalMinor } from '../../import/decimal';
import { currencyExponent } from '../../money/currency';
import {
  EDGE,
  EDGE_LINES,
  EDGE_ROWS,
  GAP,
  MIN_MATCHED,
  MIN_SCORE,
  placePhoto,
  type ConsensusNode,
  type Placement,
  type Reading,
} from './align';
import { checkReceiptLayout, lineLabel, type LayoutCheckOptions } from './checks';
import { voteLines } from './fuse';
import { betterPlace, type LinePlace, type PagePoint, type StripPlacement } from './position';
import { amountReadings, key, LINE_MATCH_MIN, lineSimilarity } from './similarity';

export { LINE_MATCH_MIN, lineSimilarity } from './similarity';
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
 * Merge of several photos of one long receipt (04 Algorithms section 3.14). The photos are
 * joined as text, not as pictures. The merge keeps one list of receipt lines (the consensus),
 * each with every reading the photos gave of it, and places the photos on it one by one, the
 * best placed photo first, by a sequence alignment of lines (align.ts). A photo may overlap the
 * others by any amount, from none to all of it, and come in any order: a repeated photo, a step
 * back up the receipt, or a photo that overlaps one two places back each land where their lines
 * are, and add only the lines the consensus has not.
 *
 * One matching line is no proof of an overlap: a receipt may list the same item many times. A
 * placement needs a run of lines, and when more than one placement fits, each is kept as a
 * candidate merge; the candidate that agrees with the receipt's own numbers (the printed count,
 * the total, the tax table, the savings) wins. When the numbers do not decide, the lines are kept
 * and flagged. Two photos with nothing in common are joined in the order they were taken, and
 * a second copy of the lines at such a seam is doubtful: the checks keep or drop it.
 *
 * Pure. Bounded: a page has at most a few hundred lines, photos are at most a dozen or two, and
 * at most `MAX_STATES` candidate merges are kept at once.
 */

/** Alternative placements of one photo that the merge keeps as candidates. */
const MAX_ALTERNATIVES = 2;
/** A placement within this score of the best one is kept as a candidate. */
const ALTERNATIVE_MARGIN = 4;
/** Most candidate merges kept at once. */
const MAX_STATES = 16;
/** Most characters that the edge of a photo cuts off a name. */
const NAME_CUT_CHARS = 5;
/** Placements looked at for one on a single line. */
const MAX_TRACED = 12;
/** A placement on at most this many lines is not sure: joining apart is a candidate too. */
const WEAK_RUN = 3;
/** Longest run of lines compared across a seam with no overlap, for a second copy. */
const MAX_REPEAT_RUN = 8;

/** One way that the bottom of photo P overlaps the top of photo Q. */
interface Overlap {
  readonly score: number;
  /** Matched line pairs (index in P, index in Q), top to bottom. */
  readonly pairs: readonly (readonly [number, number])[];
  /** Lines of P under the last match, cut at its edge (Q has them). */
  readonly pCut: number;
}

/**
 * How alike two lines are for a seam between two photos. `lineSimilarity`, with one more rule: a
 * seam match needs one field read exactly the same, the amount, the item number, or the name.
 * Look-alike lines (names that differ by a letter, amounts and item numbers one digit apart) all
 * pass `lineSimilarity` on the near evidence alone, and then any line matches any other and two
 * short photos can be joined in the wrong place. A misread field is still fine as long as another
 * one agrees exactly.
 */
export function seamSimilarity(a: LayoutLine, b: LayoutLine): number {
  const s = lineSimilarity(a, b);
  if (s < LINE_MATCH_MIN) return s;
  const others = amountReadings(b);
  const exact =
    amountReadings(a).some((x) => others.includes(x)) ||
    (a.itemNumber !== null && a.itemNumber === b.itemNumber) ||
    (key(a.name).length >= 3 && key(a.name) === key(b.name));
  return exact ? s : LINE_MATCH_MIN - 1;
}

const NEG = Number.NEGATIVE_INFINITY;

/**
 * The table of the overlap alignment. d[i][j]: best score of P[..i) (free start) against Q[..j).
 * from: 0 diag, 1 up, 2 left, 3 start.
 */
class OverlapTable {
  readonly d: number[][] = [];
  readonly from: number[][] = [];
  /** True when the path to the cell holds a match (the overlap has started). */
  private readonly started: boolean[][] = [];
  private readonly sim: number[][] = [];

  constructor(p: readonly LayoutLine[], q: readonly LayoutLine[]) {
    const n = p.length;
    const m = q.length;
    for (let i = 0; i <= n; i += 1) {
      this.d.push(new Array<number>(m + 1).fill(NEG));
      this.from.push(new Array<number>(m + 1).fill(3));
      this.started.push(new Array<boolean>(m + 1).fill(false));
    }
    for (let i = 0; i < n; i += 1) {
      this.sim.push(q.map((line) => seamSimilarity(p[i] as LayoutLine, line)));
    }
    for (let i = 0; i <= n; i += 1) (this.d[i] as number[])[0] = 0;
    for (let j = 1; j <= m; j += 1) {
      (this.d[0] as number[])[j] = -EDGE * j;
      (this.from[0] as number[])[j] = 2;
    }
    for (let i = 1; i <= n; i += 1) for (let j = 1; j <= m; j += 1) this.fill(i, j);
  }

  private startedAt(i: number, j: number): boolean {
    return (this.started[i] as boolean[])[j] === true;
  }

  private fill(i: number, j: number): void {
    const up = this.d[i - 1] as number[];
    const di = this.d[i] as number[];
    const s = (this.sim[i - 1] as number[])[j - 1] ?? NEG;
    let best = NEG;
    let way = 3;
    if (s >= LINE_MATCH_MIN && (up[j - 1] ?? NEG) > NEG) {
      best = (up[j - 1] ?? 0) + s;
      way = 0;
    }
    // A line of P not in Q: only inside the overlap (after the first match).
    const vUp = (up[j] ?? NEG) - GAP;
    if (vUp > best && this.startedAt(i - 1, j)) {
      best = vUp;
      way = 1;
    }
    // A line of Q not in P: inside the overlap, or above it (cut at the top of Q).
    const inside = this.startedAt(i, j - 1);
    const vLeft = (di[j - 1] ?? NEG) - (inside ? GAP : EDGE);
    if (vLeft > best) {
      best = vLeft;
      way = 2;
    }
    di[j] = best;
    (this.from[i] as number[])[j] = way;
    (this.started[i] as boolean[])[j] =
      way === 0 || (way === 1 && this.startedAt(i - 1, j)) || (way === 2 && inside);
  }

  /** The matched pairs of the path that ends at cell (i, j), in order. */
  trace(i: number, j: number): [number, number][] {
    const pairs: [number, number][] = [];
    let a = i;
    let b = j;
    while (a > 0 && b > 0) {
      const way = (this.from[a] as number[])[b];
      if (way === 0) {
        pairs.push([a - 1, b - 1]);
        a -= 1;
        b -= 1;
      } else if (way === 1) a -= 1;
      else if (way === 2) b -= 1;
      else break;
    }
    return pairs.reverse();
  }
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
  const table = new OverlapTable(p, q);
  const found: Overlap[] = [];
  const seen = new Set<string>();
  for (let i = n; i >= Math.max(1, n - EDGE_ROWS); i -= 1) {
    for (let j = 1; j <= m; j += 1) {
      // The overlap ends on a match.
      const score =
        (table.from[i] as number[])[j] === 0
          ? ((table.d[i] as number[])[j] ?? NEG) - EDGE * (n - i)
          : NEG;
      if (score < MIN_SCORE) continue;
      const pairs = table.trace(i, j);
      const id = pairs.map(([x, y]) => `${x}:${y}`).join(',');
      if (pairs.length < MIN_MATCHED || seen.has(id)) continue;
      seen.add(id);
      found.push({ score, pairs, pCut: n - i });
    }
  }
  found.sort((x, y) => y.score - x.score || y.pairs.length - x.pairs.length);
  return found;
}

/** A line of photo `id`, with its page and the page of its place set to that photo. */
function onPage(line: LayoutLine, id: number): LayoutLine {
  const place = line.place ?? null;
  return { ...line, page: id, place: place === null ? null : { ...place, page: id } };
}

/** The middle height of a place in strip widths, given the height over width of its photo. */
function middle(place: LinePlace | null | undefined, aspect: number): number | null {
  return place === null || place === undefined
    ? null
    : ((place.box.y0 + place.box.y1) / 2) * aspect;
}

/** The median of a non-empty list. */
function median(values: readonly number[]): number {
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

/**
 * Where each photo with lines sits in the joined view (04 Algorithms 3.12), in strip widths. A
 * photo goes under the one above it by the median shift of the lines the two share; with no
 * shared line that has a place on both, it goes right under it. Photos with no size are left
 * out; the next one goes under the last placed one.
 */
function placeStrips(
  order: readonly number[],
  pages: readonly ReceiptLayoutPage[],
  seams: readonly (readonly (readonly [number, number])[] | null)[],
): StripPlacement[] {
  const out: StripPlacement[] = [];
  let last: StripAbove | null = null;
  order.forEach((id, k) => {
    const aspect = pages[id]?.aspect ?? null;
    if (aspect === null || !(aspect > 0)) return;
    let top = 0;
    if (last !== null) {
      const seam = k > 0 && last.page === order[k - 1] ? (seams[k - 1] ?? null) : null;
      top = last.top + (seamShift(last, pages[id], aspect, pages[last.page], seam) ?? last.aspect);
    }
    out.push({ page: id, top });
    last = { page: id, top, aspect };
  });
  return out;
}

/** The photo placed last: its page, its top in the joined view and its aspect. */
interface StripAbove {
  readonly page: number;
  readonly top: number;
  readonly aspect: number;
}

/**
 * How far below the top of the photo above a photo starts: the median shift of the lines the
 * two share, or null when no shared line has a place on both.
 */
function seamShift(
  last: StripAbove,
  page: ReceiptLayoutPage | undefined,
  aspect: number,
  above: ReceiptLayoutPage | undefined,
  seam: readonly (readonly [number, number])[] | null,
): number | null {
  if (seam === null || above === undefined) return null;
  const shifts: number[] = [];
  for (const [pa, qa] of seam) {
    const ya = middle(above.lines[pa]?.place, last.aspect);
    const yb = middle(page?.lines[qa]?.place, aspect);
    if (ya !== null && yb !== null) shifts.push(ya - yb);
  }
  return shifts.length > 0 ? median(shifts) : null;
}

/**
 * The bottom of the totals block on the receipt: of the photos that read one, the highest in the
 * joined view (a card slip under the totals never moves it down). Null when no placed photo read
 * a total.
 */
function receiptTotalsEnd(
  placements: readonly StripPlacement[],
  pages: readonly ReceiptLayoutPage[],
): PagePoint | null {
  let best: { point: PagePoint; at: number } | null = null;
  for (const p of placements) {
    const page = pages[p.page];
    const y = page?.totalsEnd ?? null;
    const aspect = page?.aspect ?? null;
    if (y === null || aspect === null) continue;
    const at = p.top + y * aspect;
    if (best === null || at < best.at) best = { point: { page: p.page, y }, at };
  }
  return best === null ? null : best.point;
}

/** Share of lines with an item number from which a receipt counts as one that numbers its lines. */
const NUMBERED_SHARE = 0.7;
/** Fewest lines read before the share of numbered lines is trusted. */
const NUMBERED_MIN_LINES = 10;

/** True when at least `NUMBERED_SHARE` of the lines read (and enough of them) carry a number. */
function numbersItsLines(pages: readonly ReceiptLayoutPage[]): boolean {
  const all = pages.flatMap((p) => p.lines);
  const numbered = all.filter((l) => l.itemNumber !== null).length;
  return all.length >= NUMBERED_MIN_LINES && numbered >= NUMBERED_SHARE * all.length;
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
 */
function settleTotals(
  totals: LayoutTotals,
  lines: readonly LayoutLine[],
  options: LayoutCheckOptions,
): { totals: LayoutTotals; warnings: ReceiptLayoutWarning[] } {
  const warnings: ReceiptLayoutWarning[] = [];
  const repaired = repairTableCode(totals, lines, warnings);
  return { totals: deriveTotal(repaired, options, warnings), warnings };
}

/** A tax table code that no line has, read as the one line code that the table has not. */
function repairTableCode(
  totals: LayoutTotals,
  lines: readonly LayoutLine[],
  warnings: ReceiptLayoutWarning[],
): LayoutTotals {
  const counts = new Map<string, number>();
  for (const l of lines) {
    if (l.taxCode !== null) counts.set(l.taxCode, (counts.get(l.taxCode) ?? 0) + 1);
  }
  const tableCodes = totals.taxGroups.flatMap((g) => (g.code === null ? [] : [g.code]));
  // The table code that no line has; else the one on fewer than two lines (one line may carry
  // the same misread as the table).
  const unused = tableCodes.filter((c) => !counts.has(c));
  const lonelyTable =
    unused.length > 0 ? unused : tableCodes.filter((c) => (counts.get(c) ?? 0) < TABLE_CODE_LINES);
  const lonelyLines = [...counts.entries()]
    // A digit is a letter read wrong (`7` for `Z`), never a code of its own here.
    .filter(([c, n]) => n >= TABLE_CODE_LINES && !tableCodes.includes(c) && c >= 'A' && c <= 'Z')
    .map(([c]) => c);
  if (lonelyTable.length !== 1 || lonelyLines.length !== 1) return totals;
  const from = lonelyTable[0] as string;
  const to = lonelyLines[0] as string;
  warnings.push({
    code: 'tax_table_code_repaired',
    message: `The tax table has a row with code ${from}, which no line has; the lines have code ${to}, which the table has not. The row is read as ${to}.`,
    taxCode: to,
  });
  return {
    ...totals,
    taxGroups: totals.taxGroups.map((g) => (g.code === from ? { ...g, code: to } : g)),
  };
}

/**
 * No printed total (or one that the other numbers contradict), but the total before tax plus the
 * tax is confirmed by the payment or by the tax table: the total is that sum.
 */
function deriveTotal(
  totals: LayoutTotals,
  options: LayoutCheckOptions,
  warnings: ReceiptLayoutWarning[],
): LayoutTotals {
  const { totalExclMinor: excl, taxMinor: tax, paymentMinor: paid, totalMinor: total } = totals;
  if (excl === null || tax === null) return totals;
  const sum = excl + tax;
  const groups = totals.taxGroups;
  const tableNet = groups.reduce((n, g) => n + (g.netMinor ?? Number.NaN), 0);
  const tableTax = groups.reduce((n, g) => n + (g.taxMinor ?? Number.NaN), 0);
  const byTable = groups.length > 0 && tableNet === excl && tableTax === tax;
  const byPayment = paid === sum;
  if (total === sum || !(byPayment || (byTable && total === null))) return totals;
  const exponent = currencyExponent(options.currency);
  const money = (minor: number): string => formatDecimalMinor(minor, exponent);
  const read = total === null ? 'No total was read' : `The total was read as ${money(total)}`;
  warnings.push({
    code: 'total_derived',
    message: `${read}; the total before tax ${money(excl)} plus the tax ${money(tax)} is ${money(sum)}, which ${byPayment ? 'the payment' : 'the tax table'} confirms.`,
    expected: sum,
    ...(total === null ? {} : { actual: total, difference: sum - total }),
  });
  return { ...totals, totalMinor: sum };
}

/**
 * One line from all its readings: each field by vote (`voteLines`), the name cut at the edge of a
 * photo made whole, and the better placed reading's place.
 */
function combine(readings: readonly LayoutLine[], doubtful: boolean): LayoutLine {
  const first = readings[0] as LayoutLine;
  if (readings.length === 1) return doubtful === first.doubtful ? first : { ...first, doubtful };
  const voted = voteLines(readings);
  // A name cut at the edge of a photo is a little shorter: then the longer reading wins. A much
  // longer one holds noise around the name: then the shorter one wins.
  let name = voted.name;
  for (const line of readings) {
    const kn = key(name);
    const kl = key(line.name);
    if (kn === '') {
      name = line.name;
      continue;
    }
    if (kl === '' || kl === kn) continue;
    if (kl.includes(kn) && kl.length - kn.length <= NAME_CUT_CHARS) name = line.name;
    else if (kn.includes(kl) && kn.length - kl.length > NAME_CUT_CHARS) name = line.name;
  }
  let place: LinePlace | null = null;
  for (const line of readings) place = betterPlace(place, line.place ?? null);
  return { ...voted, name, doubtful, place };
}

/** One placed photo of a candidate merge. */
interface MergeStep {
  readonly page: number;
  /** Placements the photo had to choose from (0: it shares nothing, joined in capture order). */
  readonly options: number;
  readonly matched: number;
  /** New lines it added. */
  readonly added: number;
}

/** One candidate merge of the photos placed so far. */
interface MergeState {
  readonly nodes: readonly ConsensusNode[];
  readonly score: number;
  /** Readings left out: seen only at the edge of one photo where another shows the place. */
  readonly dropped: readonly Reading[];
  readonly steps: readonly MergeStep[];
  /**
   * Photos that added no line (a photo taken twice, or one inside another). Their readings vote,
   * but they do not count as a second photo that confirms a line.
   */
  readonly echoes: ReadonlySet<number>;
}

/** The lines of the pages, each on its page, and a cached similarity of two readings. */
function readingsOf(pages: readonly ReceiptLayoutPage[]) {
  const lines = pages.map((p, id) => p.lines.map((l) => onPage(l, id)));
  const cache = new Map<number, Float64Array>();
  const count = pages.length;
  const line = (r: Reading): LayoutLine => (lines[r.page] as LayoutLine[])[r.index] as LayoutLine;
  const similar = (a: Reading, b: Reading): number => {
    const nb = lines[b.page]?.length ?? 0;
    const k = a.page * count + b.page;
    let table = cache.get(k);
    if (table === undefined) {
      table = new Float64Array((lines[a.page]?.length ?? 0) * nb).fill(Number.NaN);
      cache.set(k, table);
    }
    const at = a.index * nb + b.index;
    let v = table[at] as number;
    if (Number.isNaN(v)) {
      v = seamSimilarity(line(a), line(b));
      table[at] = v;
    }
    return v;
  };
  /** How alike two consensus lines are: the best pair of their readings. */
  const nodeSimilar = (a: ConsensusNode, b: ConsensusNode): number => {
    let best = Number.NEGATIVE_INFINITY;
    for (const x of a.readings) for (const y of b.readings) best = Math.max(best, similar(x, y));
    return best;
  };
  return { lines, line, similar, nodeSimilar };
}

type Readings = ReturnType<typeof readingsOf>;

/**
 * The placements of photo `page` on a candidate merge, best first. `weak`: placements on a
 * single matched line too (an overlap of one line, or a run too noisy to place on its own).
 */
function placementsOf(
  state: MergeState,
  page: number,
  r: Readings,
  max: number,
  weak = false,
): Placement[] {
  const m = r.lines[page]?.length ?? 0;
  const nodes = state.nodes;
  const seams = new Set(gapsOf(nodes).map((k) => k + 1));
  return placePhoto(
    nodes.length,
    m,
    (i, j) => {
      let best = Number.NEGATIVE_INFINITY;
      for (const x of (nodes[i] as ConsensusNode).readings) {
        best = Math.max(best, r.similar(x, { page, index: j }));
      }
      return best;
    },
    (i) => (nodes[i] as ConsensusNode).readings.length === 1,
    weak ? Number.POSITIVE_INFINITY : ALTERNATIVE_MARGIN,
    max,
    (i) => seams.has(i),
    weak ? { matched: 1, score: LINE_MATCH_MIN } : undefined,
  );
}

type PlacementStep = Placement['steps'][number];

/** Builds the consensus lines of a merge with one photo placed on it. */
class PlacementBuilder {
  readonly out: ConsensusNode[] = [];
  readonly dropped: Reading[];
  /** Where the matched lines are in `out`. */
  readonly matchedAt: number[] = [];
  added = 0;
  private readonly nodes: readonly ConsensusNode[];
  private readonly m: number;
  private readonly seams: Set<number>;

  constructor(
    private readonly state: MergeState,
    private readonly page: number,
    private readonly r: Readings,
  ) {
    this.nodes = state.nodes;
    this.dropped = [...state.dropped];
    this.m = r.lines[page]?.length ?? 0;
    this.seams = new Set(gapsOf(this.nodes).map((k) => k + 1));
  }

  private fresh(index: number, doubtful = false): ConsensusNode {
    this.added += 1;
    return { readings: [{ page: this.page, index }], doubtful };
  }

  private atEdge(x: Reading): boolean {
    return x.index < EDGE_LINES || x.index >= (this.r.lines[x.page]?.length ?? 0) - EDGE_LINES;
  }

  /** The photo line is one of its first or last lines. */
  private lineAtEdge(line: number): boolean {
    return line < EDGE_LINES || line >= this.m - EDGE_LINES;
  }

  /**
   * Above the shared part: the consensus lines above it (unless they are cut copies), then the
   * photo's own new lines (unless they are copies).
   */
  head(placement: Placement): void {
    const [i0, j0] = placement.first;
    this.out.push(...this.nodes.slice(0, placement.head === 'dropNodes' ? placement.headFrom : i0));
    if (placement.head === 'extend' || placement.head === 'dropNodes') {
      for (let j = 0; j < j0; j += 1) this.out.push(this.fresh(j));
    }
  }

  step(step: PlacementStep): void {
    if (step.kind === 'match') this.match(step.node, step.line);
    else if (step.kind === 'skip') this.skip(step.node, step.line);
    else this.insert(step.node, step.line);
  }

  private match(nodeIndex: number, line: number): void {
    const node = this.nodes[nodeIndex] as ConsensusNode;
    this.matchedAt.push(this.out.length);
    this.out.push({
      readings: [...node.readings, { page: this.page, index: line }],
      doubtful: node.doubtful,
    });
  }

  /** A line the consensus has and this photo has not, inside the shared part. */
  private skip(nodeIndex: number, line: number): void {
    const node = this.nodes[nodeIndex] as ConsensusNode;
    const only = node.readings[0] as Reading;
    if (node.readings.filter((x) => !this.state.echoes.has(x.page)).length > 1) {
      this.out.push(node);
    } else if (this.atEdge(only) && !this.lineAtEdge(line)) this.dropped.push(only);
    else this.out.push({ ...node, doubtful: true });
  }

  /**
   * A line this photo has and the consensus has not, inside the shared part. At a seam that no
   * photo spanned, it is a line that no photo had shown.
   */
  private insert(nodeIndex: number, line: number): void {
    if (this.seams.has(nodeIndex)) {
      this.out.push(this.fresh(line));
      return;
    }
    const near = this.nodes[nodeIndex] ?? this.nodes[nodeIndex - 1];
    if (this.lineAtEdge(line) && near !== undefined && near.readings.some((x) => !this.atEdge(x))) {
      this.dropped.push({ page: this.page, index: line });
    } else this.out.push(this.fresh(line, true));
  }

  /** Under the shared part: the photo's own new lines, then the consensus lines under it. */
  tail(placement: Placement): void {
    const [i1, j1] = placement.last;
    if (placement.tail === 'extend' || placement.tail === 'dropNodes') {
      for (let j = j1; j < this.m; j += 1) this.out.push(this.fresh(j));
    }
    this.out.push(...this.nodes.slice(placement.tail === 'dropNodes' ? placement.tailTo : i1));
  }
}

/** The candidate merge with photo `page` placed by `placement`. */
function applyPlacement(
  state: MergeState,
  page: number,
  placement: Placement,
  options: number,
  r: Readings,
): MergeState {
  const b = new PlacementBuilder(state, page, r);
  b.head(placement);
  for (const step of placement.steps) b.step(step);
  b.tail(placement);
  const out = b.out;
  // A photo that adds lines is a second view: the lines it shares are no longer doubtful. A
  // photo that adds none may be the same view again, and confirms nothing.
  const echo = b.added === 0;
  if (!echo) {
    for (const k of b.matchedAt) out[k] = { ...(out[k] as ConsensusNode), doubtful: false };
  }
  return {
    echoes: echo ? new Set([...state.echoes, page]) : state.echoes,
    nodes: out,
    score: state.score + placement.score,
    dropped: b.dropped,
    steps: [...state.steps, { page, options, matched: placement.matched, added: b.added }],
  };
}

/**
 * The candidate merge with photo `page` joined where it shares no run of lines: in the order the
 * photos were taken (right under the lowest line of the photos taken before it, or right above
 * the first line of the photos taken after it), and at the end when it shows the end of the
 * receipt.
 */
function placeApart(
  state: MergeState,
  page: number,
  pages: readonly ReceiptLayoutPage[],
  r: Readings,
): MergeState {
  const nodes = state.nodes;
  const lowest = new Map<number, number>();
  const highest = new Map<number, number>();
  nodes.forEach((node, k) => {
    for (const x of node.readings) {
      if (!lowest.has(x.page)) lowest.set(x.page, k);
      highest.set(x.page, k);
    }
  });
  let at = nodes.length;
  if (pages[page]?.hasEnd !== true) {
    const before = [...highest.keys()].filter((p) => p < page);
    const after = [...lowest.keys()].filter((p) => p > page);
    // After everything taken before it: a step back taken earlier does not pull it up.
    if (before.length > 0) at = Math.max(...before.map((p) => highest.get(p) as number)) + 1;
    else if (after.length > 0) at = Math.min(...after.map((p) => lowest.get(p) as number));
  }
  const m = r.lines[page]?.length ?? 0;
  const own: ConsensusNode[] = [];
  for (let j = 0; j < m; j += 1) own.push({ readings: [{ page, index: j }], doubtful: false });
  return {
    nodes: [...nodes.slice(0, at), ...own, ...nodes.slice(at)],
    score: state.score,
    dropped: state.dropped,
    echoes: state.echoes,
    steps: [...state.steps, { page, options: 0, matched: 0, added: m }],
  };
}

/** For each page, the first and last consensus line it has a reading of. */
function spans(nodes: readonly ConsensusNode[]): Map<number, [number, number]> {
  const out = new Map<number, [number, number]>();
  nodes.forEach((node, k) => {
    for (const x of node.readings) {
      const s = out.get(x.page);
      if (s === undefined) out.set(x.page, [k, k]);
      else s[1] = k;
    }
  });
  return out;
}

/**
 * The seams that no photo spans: after consensus line k, no photo has a reading both at or above
 * k and below it. Something may be missing there.
 */
function gapsOf(nodes: readonly ConsensusNode[]): number[] {
  const s = [...spans(nodes).values()];
  const out: number[] = [];
  for (let k = 0; k + 1 < nodes.length; k += 1) {
    if (!s.some(([a, b]) => a <= k && b >= k + 1)) out.push(k);
  }
  return out;
}

/**
 * The consensus with the second copy at each seam with no overlap marked doubtful: the longest
 * run of lines (up to `MAX_REPEAT_RUN`) right above the seam that the lines right under it repeat.
 * Two photos with one line in common, or with a run too short or too noisy to place them, give
 * such a copy. The checks keep or drop it by the printed numbers.
 */
function markSeamCopies(nodes: readonly ConsensusNode[], r: Readings): ConsensusNode[] {
  const out = [...nodes];
  for (const k of gapsOf(nodes)) {
    let run = 0;
    for (let len = Math.min(MAX_REPEAT_RUN, k + 1, nodes.length - k - 1); len >= 1; len -= 1) {
      let all = true;
      for (let t = 0; t < len && all; t += 1) {
        const a = nodes[k - len + 1 + t] as ConsensusNode;
        const b = nodes[k + 1 + t] as ConsensusNode;
        all = r.nodeSimilar(a, b) >= LINE_MATCH_MIN;
      }
      if (all) {
        run = len;
        break;
      }
    }
    for (let t = 0; t < run; t += 1) {
      const node = out[k + 1 + t] as ConsensusNode;
      if (node.readings.length === 1) out[k + 1 + t] = { ...node, doubtful: true };
    }
  }
  return out;
}

/** Where each photo is on the receipt: by its first and last line in the consensus. */
function photoOrder(nodes: readonly ConsensusNode[], ids: readonly number[]): number[] {
  const where = spans(nodes);
  const far: [number, number] = [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER];
  return [...ids].sort((a, b) => {
    const sa = where.get(a) ?? far;
    const sb = where.get(b) ?? far;
    return sa[0] - sb[0] || sa[1] - sb[1] || a - b;
  });
}

/** The order with the photos of no lines: the ones with totals last, the others first. */
function withEmpty(
  lineOrder: readonly number[],
  empty: readonly number[],
  pages: readonly ReceiptLayoutPage[],
): number[] {
  return [
    ...empty.filter((id) => !(pages[id]?.hasEnd ?? false)),
    ...lineOrder,
    ...empty.filter((id) => pages[id]?.hasEnd ?? false),
  ];
}

/**
 * True when a line was read by two photos or more, each at its edge, the one above at its bottom
 * and the one below at its top, and by none inside it. Then the photos may show one printed line,
 * or two equal lines one under the other (the same item bought twice) that the merge read as one:
 * a second copy goes to the checks, kept only when the printed numbers need it.
 */
function atSeamOnly(node: ConsensusNode, r: Readings): boolean {
  if (new Set(node.readings.map((x) => x.page)).size < 2) return false;
  let bottom = false;
  let top = false;
  for (const x of node.readings) {
    const n = r.lines[x.page]?.length ?? 0;
    const atTop = x.index < EDGE_LINES;
    const atBottom = x.index >= n - EDGE_LINES;
    if (!atTop && !atBottom) return false;
    if (atTop && !atBottom) top = true;
    if (atBottom && !atTop) bottom = true;
  }
  return top && bottom;
}

/** A candidate merge checked against the printed numbers. */
interface Finished {
  readonly state: MergeState;
  readonly result: ReturnType<typeof checkReceiptLayout>;
  readonly unnumbered: readonly LayoutLine[];
  readonly ok: number;
}

/** Warns of photos with no line and no totals. */
function emptyPageWarnings(
  pages: readonly ReceiptLayoutPage[],
  empty: readonly number[],
  warnings: ReceiptLayoutWarning[],
): void {
  for (const id of empty) {
    const t = pages[id]?.totals;
    const hasTotals =
      t !== undefined && (t.totalMinor !== null || t.taxGroups.length > 0 || t.itemsSold !== null);
    if (hasTotals) continue;
    warnings.push({
      code: 'page_empty',
      message: `No line was read on photo ${id + 1}.`,
      pages: [id],
    });
  }
}

/** The next photo: the one the best candidate places best; else the first taken of the rest. */
function nextPhoto(top: MergeState, left: ReadonlySet<number>, r: Readings): number {
  let next = Math.min(...left);
  let nextScore = Number.NEGATIVE_INFINITY;
  for (const id of [...left].sort((a, b) => a - b)) {
    const score = placementsOf(top, id, r, 1)[0]?.score ?? Number.NEGATIVE_INFINITY;
    if (score > nextScore) {
      next = id;
      nextScore = score;
    }
  }
  return next;
}

/** The candidates of one merge with photo `next` placed on it. */
function growState(
  state: MergeState,
  next: number,
  pages: readonly ReceiptLayoutPage[],
  r: Readings,
): MergeState[] {
  const grown: MergeState[] = [];
  const options = placementsOf(state, next, r, MAX_ALTERNATIVES);
  // A short or missing overlap is not sure: the photo joined in capture order, and on its
  // best single line, are candidates too. The printed numbers choose.
  const best = options[0];
  if (best === undefined || best.matched <= WEAK_RUN) {
    grown.push(placeApart(state, next, pages, r));
    const single = placementsOf(state, next, r, MAX_TRACED, true).find((o) => o.matched === 1);
    if (single !== undefined) {
      // One line is no proof: it scores nothing, so only the printed numbers can choose it.
      grown.push(applyPlacement(state, next, { ...single, score: 0 }, 1, r));
    }
  }
  for (const o of options) grown.push(applyPlacement(state, next, o, options.length, r));
  return grown;
}

/** The candidate merges of the photos with lines, best first. */
function candidateMerges(
  withLines: readonly number[],
  pages: readonly ReceiptLayoutPage[],
  r: Readings,
): MergeState[] {
  let states: MergeState[] = [{ nodes: [], score: 0, dropped: [], steps: [], echoes: new Set() }];
  // The first photo: the one with the most lines (the first taken on a tie).
  const start = withLines.reduce<number | null>(
    (best, id) =>
      best === null || (pages[id]?.lines.length ?? 0) > (pages[best]?.lines.length ?? 0)
        ? id
        : best,
    null,
  );
  if (start === null) return states;
  states = [placeApart(states[0] as MergeState, start, pages, r)];
  const left = new Set(withLines);
  left.delete(start);
  while (left.size > 0) {
    const next = nextPhoto(states[0] as MergeState, left, r);
    const grown = states.flatMap((state) => growState(state, next, pages, r));
    grown.sort((a, b) => b.score - a.score);
    states = grown.slice(0, MAX_STATES);
    left.delete(next);
  }
  return states;
}

/** The lines of a consensus, and the node of each. */
function consensusLines(
  nodes: readonly ConsensusNode[],
  r: Readings,
): { lines: LayoutLine[]; nodeOf: ConsensusNode[] } {
  const lines: LayoutLine[] = [];
  const nodeOf: ConsensusNode[] = [];
  // A run of such lines gets its copies after the run: A B A' B', as two equal runs print.
  let run: { line: LayoutLine; node: ConsensusNode }[] = [];
  const flush = (): void => {
    for (const x of run) {
      lines.push({ ...x.line, speculative: true, doubtful: false });
      nodeOf.push(x.node);
    }
    run = [];
  };
  for (const node of markSeamCopies(nodes, r)) {
    const line = combine(node.readings.map(r.line), node.doubtful);
    const seamOnly = atSeamOnly(node, r);
    if (!seamOnly) flush();
    lines.push(line);
    nodeOf.push(node);
    if (seamOnly) run.push({ line, node });
  }
  flush();
  return { lines, nodeOf };
}

/** A candidate merge checked against the printed numbers. */
function finishState(
  state: MergeState,
  r: Readings,
  numbered: boolean,
  totals: LayoutTotals,
  options: LayoutCheckOptions,
): Finished {
  const { lines, nodeOf } = consensusLines(state.nodes, r);
  // On a receipt that numbers its lines, a line with no number that only one photo has is
  // most likely noise, a size or weight row read as a price, or half of a line read twice.
  const unnumbered = numbered
    ? lines.filter((l, k) => l.itemNumber === null && nodeOf[k]?.readings.length === 1)
    : [];
  const kept = unnumbered.length === 0 ? lines : lines.filter((l) => !unnumbered.includes(l));
  const result = checkReceiptLayout(kept, totals, options);
  return { state, result, unnumbered, ok: result.checks.filter((c) => c.ok).length };
}

/** The seams of neighbouring photos: the lines they share. */
function seamsOf(
  chosen: MergeState,
  lineOrder: readonly number[],
  r: Readings,
): { pairs: ((readonly [number, number])[] | null)[]; info: LayoutSeam[] } {
  const seamPairs: ((readonly [number, number])[] | null)[] = [];
  const info: LayoutSeam[] = [];
  for (let k = 1; k < lineOrder.length; k += 1) {
    const a = lineOrder[k - 1] as number;
    const b = lineOrder[k] as number;
    const pairs: [number, number][] = [];
    let score = 0;
    for (const node of chosen.nodes) {
      const x = node.readings.find((y) => y.page === a);
      const y = node.readings.find((z) => z.page === b);
      if (x === undefined || y === undefined) continue;
      pairs.push([x.index, y.index]);
      score += r.similar(x, y);
    }
    seamPairs.push(pairs.length === 0 ? null : pairs);
    info.push({ above: a, below: b, matched: pairs.length, score });
  }
  return { pairs: seamPairs, info };
}

/** Warnings about how the chosen merge joined the photos. */
function seamWarnings(
  chosen: MergeState,
  lineOrder: readonly number[],
  warnings: ReceiptLayoutWarning[],
): void {
  for (const k of gapsOf(chosen.nodes)) {
    const above = chosen.nodes[k]?.readings[0]?.page ?? 0;
    const below = chosen.nodes[k + 1]?.readings[0]?.page ?? 0;
    warnings.push({
      code: 'pages_not_overlapping',
      message: `Photos may not overlap between photo ${above + 1} and photo ${below + 1}: lines may be missing between them.`,
      pages: [above, below],
    });
  }
  for (const step of chosen.steps) {
    if (step.options > 1) {
      const above = lineOrder[lineOrder.indexOf(step.page) - 1] ?? step.page;
      warnings.push({
        code: 'seam_ambiguous',
        message: `Photos ${above + 1} and ${step.page + 1} overlap in more than one way (the same items repeat); the overlap of ${step.matched} lines agrees best with the printed totals. Check the lines there.`,
        pages: [above, step.page],
      });
    }
    if (step.options > 0 && step.added === 0 && chosen.steps[0]?.page !== step.page) {
      warnings.push({
        code: 'page_redundant',
        message: `Photo ${step.page + 1} shows no line that the other photos do not show; it was used to check their readings.`,
        pages: [step.page],
      });
    }
  }
}

/** Warnings about lines that a tie kept or that were left out. */
function lineWarnings(
  final: Finished,
  finished: readonly Finished[],
  r: Readings,
  exponent: number,
  warnings: ReceiptLayoutWarning[],
): void {
  // A candidate with other lines that the printed numbers like just as much: the lines are kept.
  const tied = finished.find(
    (f) => f !== final && f.ok === final.ok && f.result.lines.length < final.result.lines.length,
  );
  if (tied !== undefined) {
    warnings.push({
      code: 'seam_ambiguous',
      message: `The photos can be joined in more than one way, and the printed numbers do not tell which: ${final.result.lines.length - tied.result.lines.length} more lines are kept. Check for lines read twice.`,
    });
  }
  for (const x of final.state.dropped) {
    warnings.push({
      code: 'seam_line_dropped',
      message: `${lineLabel(r.line(x), exponent)}: seen only at the edge of one photo, where the other photo shows the same place without it; left out. Check it.`,
      pages: [x.page],
    });
  }
  for (const line of final.unnumbered) {
    warnings.push({
      code: 'line_unnumbered_dropped',
      message: `${lineLabel(line, exponent)}: read in one photo only and with no item number, where the other lines have one; left out. Add it if it is an item.`,
      pages: [line.page],
    });
  }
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
  const numbered = numbersItsLines(pages);
  const r = readingsOf(pages);
  const withLines: number[] = [];
  const empty: number[] = [];
  pages.forEach((page, id) => {
    if (page.lines.length > 0) withLines.push(id);
    else empty.push(id);
  });
  emptyPageWarnings(pages, empty, warnings);
  const states = candidateMerges(withLines, pages, r);

  const settled = settleTotals(
    mergeTotals(
      withEmpty(photoOrder((states[0] as MergeState).nodes, withLines), empty, pages),
      pages,
    ),
    pages.flatMap((p) => p.lines),
    options,
  );
  const totals = settled.totals;
  warnings.push(...settled.warnings);

  // Each candidate checked against the printed numbers.
  const finished = states.map((state) => finishState(state, r, numbered, totals, options));
  // The most checks that pass; then the best placements; then the most lines kept.
  finished.sort(
    (a, b) =>
      b.ok - a.ok || b.state.score - a.state.score || b.result.lines.length - a.result.lines.length,
  );
  const final = finished[0] as Finished;
  const chosen = final.state;
  const lineOrder = photoOrder(chosen.nodes, withLines);
  // Photos with no lines: the ones with totals go last, the others first.
  const order = withEmpty(lineOrder, empty, pages);
  const seams = seamsOf(chosen, lineOrder, r);
  seamWarnings(chosen, lineOrder, warnings);
  lineWarnings(final, finished, r, currencyExponent(options.currency), warnings);
  const placements = placeStrips(lineOrder, pages, seams.pairs);
  return {
    ...final.result,
    warnings: [...warnings, ...final.result.warnings],
    totals,
    order,
    seams: seams.info,
    placements,
    totalsEnd: receiptTotalsEnd(placements, pages),
  };
}
