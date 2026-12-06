import { LINE_MATCH_MIN } from './similarity';

/*
 * The sequence alignment of the page merge (04 Algorithms 3.10). The merge keeps one list of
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
export const EXTEND = 0.05;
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
export type EndKind =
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
export type AlignStep =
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
  const NEG = Number.NEGATIVE_INFINITY;
  const w = m + 1;
  const S = new Float64Array((n + 1) * w).fill(NEG);
  const M = new Float64Array((n + 1) * w).fill(NEG);
  /** How S was reached: 0 a match, 1 a skipped node, 2 an inserted line. */
  const sFrom = new Uint8Array((n + 1) * w);
  /** How a match was reached: 0 after the alignment so far, 1 as the first match. */
  const mFrom = new Uint8Array((n + 1) * w);
  // The nearest open seam at or above each node, and at or below it (the ends are open), and a
  // running count of nodes that more than one photo read, so a range can be asked if all single.
  const seamAbove = new Int32Array(n + 1);
  const seamBelow = new Int32Array(n + 1);
  const shared = new Int32Array(n + 1);
  for (let i = 0; i <= n; i += 1) {
    seamAbove[i] = i === 0 || open(i) ? i : (seamAbove[i - 1] as number);
    shared[i] = i === 0 ? 0 : (shared[i - 1] as number) + (single(i - 1) ? 0 : 1);
  }
  for (let i = n; i >= 0; i -= 1)
    seamBelow[i] = i === n || open(i) ? i : (seamBelow[i + 1] as number);
  const allSingle = (a: number, b: number): boolean => shared[b] === shared[a];
  const head = (i: number, j: number) => {
    const from = seamAbove[i] as number;
    return endCost(j, i - from, allSingle(from, i));
  };
  const tail = (i: number, j: number) => {
    const to = seamBelow[i] as number;
    return endCost(m - j, to - i, allSingle(i, to));
  };
  const sim = new Float64Array(n * m);
  for (let i = 0; i < n; i += 1) for (let j = 0; j < m; j += 1) sim[i * m + j] = similar(i, j);

  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const at = i * w + j;
      const s = sim[(i - 1) * m + (j - 1)] as number;
      let mv = NEG;
      if (s >= LINE_MATCH_MIN) {
        const cont = S[(i - 1) * w + (j - 1)] as number;
        const start = head(i - 1, j - 1).cost;
        if (cont > NEG && cont >= start) {
          mv = cont + s;
          mFrom[at] = 0;
        } else if (start > NEG) {
          mv = start + s;
          mFrom[at] = 1;
        }
      }
      M[at] = mv;
      let best = mv;
      let from = 0;
      const up = (S[(i - 1) * w + j] as number) - GAP;
      if (up > best) {
        best = up;
        from = 1;
      }
      const left = (S[i * w + j - 1] as number) - (open(i) ? EXTEND : GAP);
      if (left > best) {
        best = left;
        from = 2;
      }
      S[at] = best;
      sFrom[at] = from;
    }
  }

  const ends: { i: number; j: number; score: number }[] = [];
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const mv = M[i * w + j] as number;
      if (mv === NEG) continue;
      const score = mv + tail(i, j).cost;
      if (score >= least.score) ends.push({ i, j, score });
    }
  }
  ends.sort((a, b) => b.score - a.score || b.i - a.i || b.j - a.j);
  const out: Placement[] = [];
  const seen = new Set<string>();
  for (const end of ends.slice(0, MAX_TRACES)) {
    const top = out[0];
    if (top !== undefined && (top.score - end.score > margin || out.length >= max)) break;
    const steps: AlignStep[] = [];
    let i = end.i;
    let j = end.j;
    let matchCell = true;
    let first: [number, number] = [i - 1, j - 1];
    for (;;) {
      if (matchCell) {
        steps.push({ kind: 'match', node: i - 1, line: j - 1 });
        first = [i - 1, j - 1];
        const started = mFrom[i * w + j] === 1;
        i -= 1;
        j -= 1;
        if (started) break;
        matchCell = false;
        continue;
      }
      const from = sFrom[i * w + j];
      if (from === 0) matchCell = true;
      else if (from === 1) {
        steps.push({ kind: 'skip', node: i - 1, line: j });
        i -= 1;
      } else {
        steps.push({ kind: 'insert', node: i, line: j - 1 });
        j -= 1;
      }
    }
    steps.reverse();
    const matched = steps.filter((s) => s.kind === 'match').length;
    if (matched < least.matched) continue;
    const h = head(first[0], first[1]);
    const t = tail(end.i, end.j);
    const id = `${steps
      .filter((s) => s.kind === 'match')
      .map((s) => `${s.node}:${s.line}`)
      .join(',')}|${h.kind}|${t.kind}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      score: end.score,
      steps,
      matched,
      first,
      last: [end.i, end.j],
      headFrom: seamAbove[first[0]] as number,
      tailTo: seamBelow[end.i] as number,
      head: h.kind,
      tail: t.kind,
    });
  }
  return out;
}
