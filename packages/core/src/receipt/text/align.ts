import { LINE_MATCH_MIN } from './similarity';

/*
 * The sequence alignment of the page merge (04 Algorithms 3.14). The merge keeps one list of
 * receipt lines, the consensus, each with the readings that the photos gave of it. A photo is
 * placed on the consensus by an alignment of its lines with the consensus lines: a matched pair
 * scores how alike the two lines are, a line that one side has inside the shared part costs
 * `GAP`. The photo may land anywhere: above the consensus, below it, across one end, or wholly
 * inside it (a repeated photo, a step back, a photo two places back). Its lines above and below
 * the shared part either extend the consensus (at its ends) or are copies cut at the edge of a
 * photo (inside it), at a small cost each.
 *
 * Pure. Bounded: the table is consensus lines times photo lines, and only the best few ends are
 * traced back.
 */

/** Penalty of a line that one side has inside the shared part and the other has not. */
export const GAP = 1.5;
/** Penalty of a line cut at the edge of a photo (a copy of a line the other side has). */
export const EDGE = 0.5;
/** Penalty of a line that extends the consensus past its end: tiny, to prefer a match. */
const EXTEND = 0.05;
/** Most lines at one end that may be cut copies. */
export const EDGE_ROWS = 5;
/** Lines this close to the top or bottom of a photo lie at its edge, where print is least sharp. */
export const EDGE_LINES = 2;
/** Fewest matched lines of a placement. */
export const MIN_MATCHED = 2;
/** Lowest score of a placement. */
export const MIN_SCORE = 6;
/** Placements traced back at most, best first, when looking for alternatives. */
const MAX_TRACES = 40;

/** One reading of a line: the photo and the index of the line in it. */
export interface Reading {
  readonly page: number;
  readonly index: number;
}

/** One line of the consensus: its readings, and whether one photo saw it where another did not. */
export interface ConsensusNode {
  readonly readings: readonly Reading[];
  readonly doubtful: boolean;
}

/** What happens to the lines at one end of a placement. */
type EndKind =
  /** No line of the photo past the shared part. */
  | 'none'
  /** The photo's lines go past the end of the consensus: new lines. */
  | 'extend'
  /** The photo's lines past the shared part are copies cut at its edge: left out. */
  | 'dropPhoto'
  /**
   * The consensus lines past the shared part, up to the end or to a seam no photo spans, are cut
   * at their photo's edge: the photo's lines win.
   */
  | 'dropNodes';

/** One step inside the shared part. */
type AlignStep =
  | { readonly kind: 'match'; readonly node: number; readonly line: number }
  /** A consensus line that the photo has not; `line` is the photo line that comes next. */
  | { readonly kind: 'skip'; readonly node: number; readonly line: number }
  /** A photo line that the consensus has not; `node` is the consensus line that comes next. */
  | { readonly kind: 'insert'; readonly node: number; readonly line: number };

/** One way to place a photo on the consensus. */
export interface Placement {
  readonly score: number;
  readonly steps: readonly AlignStep[];
  readonly matched: number;
  /** First matched node and line. */
  readonly first: readonly [number, number];
  /** One past the last matched node and line. */
  readonly last: readonly [number, number];
  readonly head: EndKind;
  readonly tail: EndKind;
  /** With `dropNodes`: the first node dropped above the shared part (an open seam or 0). */
  readonly headFrom: number;
  /** With `dropNodes`: one past the last node dropped under it (an open seam or the end). */
  readonly tailTo: number;
}

/** Best cost of an end and its kind: `inner` lines of the photo, `outer` consensus lines. */
function endCost(
  photoLines: number,
  nodeLines: number,
  nodesSingle: boolean,
): { cost: number; kind: EndKind } {
  if (photoLines === 0) return { cost: 0, kind: 'none' };
  if (nodeLines === 0) return { cost: -EXTEND * photoLines, kind: 'extend' };
  let best = { cost: Number.NEGATIVE_INFINITY, kind: 'none' as EndKind };
  if (photoLines <= EDGE_ROWS) best = { cost: -EDGE * photoLines, kind: 'dropPhoto' };
  if (nodeLines <= EDGE_ROWS && nodesSingle) {
    const cost = -EDGE * nodeLines - EXTEND * photoLines;
    if (cost > best.cost) best = { cost, kind: 'dropNodes' };
  }
  return best;
}

const NEG = Number.NEGATIVE_INFINITY;

/** The open seams and the nodes that more than one photo read, for the end costs. */
class Seams {
  /** The nearest open seam at or above each node (the top is open). */
  readonly above: Int32Array;
  /** The nearest open seam at or below each node (the end is open). */
  readonly below: Int32Array;
  /** A running count of nodes that more than one photo read. */
  private readonly shared: Int32Array;

  constructor(
    n: number,
    private readonly m: number,
    single: (node: number) => boolean,
    open: (node: number) => boolean,
  ) {
    this.above = new Int32Array(n + 1);
    this.below = new Int32Array(n + 1);
    this.shared = new Int32Array(n + 1);
    for (let i = 0; i <= n; i += 1) {
      this.above[i] = i === 0 || open(i) ? i : (this.above[i - 1] as number);
      this.shared[i] = i === 0 ? 0 : (this.shared[i - 1] as number) + (single(i - 1) ? 0 : 1);
    }
    for (let i = n; i >= 0; i -= 1) {
      this.below[i] = i === n || open(i) ? i : (this.below[i + 1] as number);
    }
  }

  /** Only one photo read each node from `a` to `b`. */
  private allSingle(a: number, b: number): boolean {
    return this.shared[b] === this.shared[a];
  }

  /** The cost of the photo lines above line `j` when the shared part starts at node `i`. */
  head(i: number, j: number): { cost: number; kind: EndKind } {
    const from = this.above[i] as number;
    return endCost(j, i - from, this.allSingle(from, i));
  }

  /** The cost of the photo lines from line `j` on when the shared part ends at node `i`. */
  tail(i: number, j: number): { cost: number; kind: EndKind } {
    const to = this.below[i] as number;
    return endCost(this.m - j, to - i, this.allSingle(i, to));
  }
}

/** The alignment tables of a photo on the consensus (a local alignment with open ends). */
class AlignTable {
  private readonly w: number;
  /** Best score of an alignment ending at a cell. */
  private readonly S: Float64Array;
  /** Best score of an alignment ending with a match at a cell. */
  readonly M: Float64Array;
  /** How S was reached: 0 a match, 1 a skipped node, 2 an inserted line. */
  private readonly sFrom: Uint8Array;
  /** How a match was reached: 0 after the alignment so far, 1 as the first match. */
  private readonly mFrom: Uint8Array;
  private readonly sim: Float64Array;

  constructor(
    private readonly n: number,
    private readonly m: number,
    similar: (node: number, line: number) => number,
    private readonly open: (node: number) => boolean,
    private readonly seams: Seams,
  ) {
    this.w = m + 1;
    const size = (n + 1) * this.w;
    this.S = new Float64Array(size).fill(NEG);
    this.M = new Float64Array(size).fill(NEG);
    this.sFrom = new Uint8Array(size);
    this.mFrom = new Uint8Array(size);
    this.sim = new Float64Array(n * m);
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < m; j += 1) this.sim[i * m + j] = similar(i, j);
    }
    for (let i = 1; i <= n; i += 1) for (let j = 1; j <= m; j += 1) this.fill(i, j);
  }

  /** The score of a match at cell (i, j): after the alignment so far, or as its first match. */
  private matchAt(i: number, j: number, at: number): number {
    const s = this.sim[(i - 1) * this.m + (j - 1)] as number;
    if (s < LINE_MATCH_MIN) return NEG;
    const cont = this.S[(i - 1) * this.w + (j - 1)] as number;
    const start = this.seams.head(i - 1, j - 1).cost;
    if (cont > NEG && cont >= start) {
      this.mFrom[at] = 0;
      return cont + s;
    }
    if (start > NEG) {
      this.mFrom[at] = 1;
      return start + s;
    }
    return NEG;
  }

  private fill(i: number, j: number): void {
    const w = this.w;
    const at = i * w + j;
    const mv = this.matchAt(i, j, at);
    this.M[at] = mv;
    let best = mv;
    let from = 0;
    const up = (this.S[(i - 1) * w + j] as number) - GAP;
    if (up > best) {
      best = up;
      from = 1;
    }
    const left = (this.S[i * w + j - 1] as number) - (this.open(i) ? EXTEND : GAP);
    if (left > best) {
      best = left;
      from = 2;
    }
    this.S[at] = best;
    this.sFrom[at] = from;
  }

  /** Match cells whose alignment with its ends scores at least `least`, best first. */
  ends(least: number): { i: number; j: number; score: number }[] {
    const ends: { i: number; j: number; score: number }[] = [];
    for (let i = 1; i <= this.n; i += 1) {
      for (let j = 1; j <= this.m; j += 1) {
        const mv = this.M[i * this.w + j] as number;
        if (mv === NEG) continue;
        const score = mv + this.seams.tail(i, j).cost;
        if (score >= least) ends.push({ i, j, score });
      }
    }
    return ends.sort((a, b) => b.score - a.score || b.i - a.i || b.j - a.j);
  }

  /** The steps of the alignment that ends with a match at cell (i, j), and its first match. */
  trace(endI: number, endJ: number): { steps: AlignStep[]; first: [number, number] } {
    const steps: AlignStep[] = [];
    let i = endI;
    let j = endJ;
    for (;;) {
      // A match cell.
      steps.push({ kind: 'match', node: i - 1, line: j - 1 });
      const started = this.mFrom[i * this.w + j] === 1;
      i -= 1;
      j -= 1;
      if (started) break;
      // Skips and inserts back to the next match.
      for (let from = this.sFrom[i * this.w + j]; from !== 0; from = this.sFrom[i * this.w + j]) {
        if (from === 1) {
          steps.push({ kind: 'skip', node: i - 1, line: j });
          i -= 1;
        } else {
          steps.push({ kind: 'insert', node: i, line: j - 1 });
          j -= 1;
        }
      }
    }
    steps.reverse();
    return { steps, first: [i, j] };
  }
}

/**
 * The placements of a photo of `m` lines on a consensus of `n` nodes, best first: the best one
 * and the others within `margin` of it that place the photo differently, at most `max`.
 * `similar(node, line)` is how alike a consensus line and a photo line are. `single(node)` is
 * true when only one photo read the node (only such nodes may be dropped as cut copies). Empty
 * when no placement holds `MIN_MATCHED` lines and `MIN_SCORE`. `open(i)` is true when no
 * photo spans the seam right above node i (two parts joined in capture order): there the photo's
 * lines may come in as new lines, like at the ends of the consensus.
 */
export function placePhoto(
  n: number,
  m: number,
  similar: (node: number, line: number) => number,
  single: (node: number) => boolean,
  margin: number,
  max: number,
  open: (node: number) => boolean = () => false,
  least: { matched: number; score: number } = { matched: MIN_MATCHED, score: MIN_SCORE },
): Placement[] {
  if (n === 0 || m === 0) return [];
  const seams = new Seams(n, m, single, open);
  const table = new AlignTable(n, m, similar, open, seams);
  const out: Placement[] = [];
  const seen = new Set<string>();
  for (const end of table.ends(least.score).slice(0, MAX_TRACES)) {
    const top = out[0];
    if (top !== undefined && (top.score - end.score > margin || out.length >= max)) break;
    const { steps, first } = table.trace(end.i, end.j);
    const matches = steps.filter((s) => s.kind === 'match');
    if (matches.length < least.matched) continue;
    const h = seams.head(first[0], first[1]);
    const t = seams.tail(end.i, end.j);
    const id = `${matches.map((s) => `${s.node}:${s.line}`).join(',')}|${h.kind}|${t.kind}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      score: end.score,
      steps,
      matched: matches.length,
      first,
      last: [end.i, end.j],
      headFrom: seams.above[first[0]] as number,
      tailTo: seams.below[end.i] as number,
      head: h.kind,
      tail: t.kind,
    });
  }
  return out;
}
