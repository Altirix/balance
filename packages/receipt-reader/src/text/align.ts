import { at } from '@balance/core';
import { LINE_MATCH_MIN } from './similarity';

/*
 * The sequence alignment of the page merge (04 Algorithms 3.14).
 */

const GAP = 1.5;
const EDGE = 0.5;
const EXTEND = 0.05;
const EDGE_ROWS = 5;
/** Lines this close to the top or bottom of a photo lie at its edge, where print is least sharp. */
export const EDGE_LINES = 2;
const MIN_MATCHED = 2;
const MIN_SCORE = 6;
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

type EndKind = 'none' | 'extend' | 'dropPhoto' | 'dropNodes';

type AlignStep =
  | { readonly kind: 'match'; readonly node: number; readonly line: number }
  | { readonly kind: 'skip'; readonly node: number; readonly line: number }
  | { readonly kind: 'insert'; readonly node: number; readonly line: number };

/** One way to place a photo on the consensus. */
export interface Placement {
  readonly score: number;
  readonly steps: readonly AlignStep[];
  readonly matched: number;
  readonly first: readonly [number, number];
  readonly last: readonly [number, number];
  readonly head: EndKind;
  readonly tail: EndKind;
  readonly headFrom: number;
  readonly tailTo: number;
}

function endCost(
  photoLines: number,
  nodeLines: number,
  nodesSingle: boolean,
): { cost: number; kind: EndKind } {
  if (photoLines === 0) return { cost: 0, kind: 'none' };
  if (nodeLines === 0) return { cost: -EXTEND * photoLines, kind: 'extend' };
  let best: { cost: number; kind: EndKind } = { cost: Number.NEGATIVE_INFINITY, kind: 'none' };
  if (photoLines <= EDGE_ROWS) best = { cost: -EDGE * photoLines, kind: 'dropPhoto' };
  if (nodeLines <= EDGE_ROWS && nodesSingle) {
    const cost = -EDGE * nodeLines - EXTEND * photoLines;
    if (cost > best.cost) best = { cost, kind: 'dropNodes' };
  }
  return best;
}

const NEG = Number.NEGATIVE_INFINITY;

class Seams {
  readonly above: Int32Array;
  readonly below: Int32Array;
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
      this.above[i] = i === 0 || open(i) ? i : at(this.above, i - 1);
      this.shared[i] = i === 0 ? 0 : at(this.shared, i - 1) + (single(i - 1) ? 0 : 1);
    }
    for (let i = n; i >= 0; i -= 1) {
      this.below[i] = i === n || open(i) ? i : at(this.below, i + 1);
    }
  }

  private allSingle(a: number, b: number): boolean {
    return this.shared[b] === this.shared[a];
  }

  head(i: number, j: number): { cost: number; kind: EndKind } {
    const from = at(this.above, i);
    return endCost(j, i - from, this.allSingle(from, i));
  }

  tail(i: number, j: number): { cost: number; kind: EndKind } {
    const to = at(this.below, i);
    return endCost(this.m - j, to - i, this.allSingle(i, to));
  }
}

class AlignTable {
  private readonly w: number;
  private readonly S: Float64Array;
  readonly M: Float64Array;
  private readonly sFrom: Uint8Array;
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

  private matchAt(i: number, j: number, slot: number): number {
    const s = at(this.sim, (i - 1) * this.m + (j - 1));
    if (s < LINE_MATCH_MIN) return NEG;
    const cont = at(this.S, (i - 1) * this.w + (j - 1));
    const start = this.seams.head(i - 1, j - 1).cost;
    if (cont > NEG && cont >= start) {
      this.mFrom[slot] = 0;
      return cont + s;
    }
    if (start > NEG) {
      this.mFrom[slot] = 1;
      return start + s;
    }
    return NEG;
  }

  private fill(i: number, j: number): void {
    const w = this.w;
    const slot = i * w + j;
    const mv = this.matchAt(i, j, slot);
    this.M[slot] = mv;
    let best = mv;
    let from = 0;
    const up = at(this.S, (i - 1) * w + j) - GAP;
    if (up > best) {
      best = up;
      from = 1;
    }
    const left = at(this.S, i * w + j - 1) - (this.open(i) ? EXTEND : GAP);
    if (left > best) {
      best = left;
      from = 2;
    }
    this.S[slot] = best;
    this.sFrom[slot] = from;
  }

  ends(least: number): { i: number; j: number; score: number }[] {
    const ends: { i: number; j: number; score: number }[] = [];
    for (let i = 1; i <= this.n; i += 1) {
      for (let j = 1; j <= this.m; j += 1) {
        const mv = at(this.M, i * this.w + j);
        if (mv === NEG) continue;
        const score = mv + this.seams.tail(i, j).cost;
        if (score >= least) ends.push({ i, j, score });
      }
    }
    return ends.sort((a, b) => b.score - a.score || b.i - a.i || b.j - a.j);
  }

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
 * The placements of a photo of `m` lines on a consensus of `n` nodes, best first: the best one and
 * the others within `margin` of it that place the photo differently, at most `max`.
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
      headFrom: at(seams.above, first[0]),
      tailTo: at(seams.below, end.i),
      head: h.kind,
      tail: t.kind,
    });
  }
  return out;
}
