import type { LayoutLine, LayoutTaxGroup, LayoutTotals, ReceiptLayoutPage } from './layout-types';
import { amountReadings, key, LINE_MATCH_MIN, lineSimilarity, nameRatio } from './similarity';

/*
 * Readings of one photo combined (D33). OCR of a receipt photo in an unusual font misreads a
 * different few characters each time the picture is prepared a little differently (another
 * scale, another threshold). The reader can read the same photo two or three ways and let the
 * readings vote, field by field: the amount, the item number, the name, the code. The same vote
 * joins the two readings of a line that two overlapping photos share (merge.ts).
 *
 * The vote never makes up a value: every value it picks was read at least once, and a value
 * that two readings agree on beats one that only one reading has. Each line keeps the runner-up
 * amount as its second reading, for the checks.
 *
 * Pure. Bounded: an alignment of two readings is a table of their lines.
 */

/** A line of one reading in a group of readings of the same printed line. */
interface Member {
  readonly line: LayoutLine;
  /** Index of the reading. */
  readonly reading: number;
}

/** Similarity of two readings of one photo: a lost minus sign does not part them. */
function readingSimilarity(a: LayoutLine, b: LayoutLine): number {
  if (a.lineMinor < 0 === b.lineMinor < 0) return lineSimilarity(a, b);
  const flip = (l: LayoutLine): LayoutLine => ({
    ...l,
    lineMinor: -l.lineMinor,
    altLineMinor: l.altLineMinor === null ? null : -l.altLineMinor,
  });
  // The same line but for the sign: it must agree on the number or the name besides the amount.
  return lineSimilarity(a, flip(b)) - 1;
}

/** Counts of values; the most counted, ties to the earliest seen with the best weight. */
function vote<T>(values: readonly { value: T; weight: number }[], same: (a: T, b: T) => boolean) {
  const tally: { value: T; count: number; weight: number }[] = [];
  for (const v of values) {
    const at = tally.find((t) => same(t.value, v.value));
    if (at === undefined) tally.push({ value: v.value, count: 1, weight: v.weight });
    else {
      at.count += 1;
      at.weight = Math.max(at.weight, v.weight);
    }
  }
  tally.sort((a, b) => b.count - a.count || b.weight - a.weight);
  return tally;
}

/**
 * One line from several readings of it, field by field. The amount: every reading gives its line
 * amount and its quantity times unit price; the value given most often wins, the runner-up is
 * the second reading. The other fields: the value most readings gave, ties to the reading with
 * the higher OCR confidence. A name is the one most like the others.
 */
export function voteLines(lines: readonly LayoutLine[]): LayoutLine {
  const first = lines[0];
  if (first === undefined) throw new Error('voteLines needs a line');
  if (lines.length === 1) return first;
  const weight = (l: LayoutLine): number => l.confidence ?? 0;
  const best = [...lines].sort((a, b) => weight(b) - weight(a))[0] as LayoutLine;
  // The sign: a minus is lost more often than one is made up.
  const negatives = lines.filter((l) => l.lineMinor < 0).length;
  const negative = negatives * 2 >= lines.length;
  const amounts = vote(
    lines.flatMap((l) =>
      amountReadings(l).map((value, k) => ({
        value: Math.abs(value),
        // The printed line amount counts a little more than the product.
        weight: weight(l) + (k === 0 ? 0.5 : 0),
      })),
    ),
    (a, b) => a === b,
  );
  const top = amounts[0] as { value: number; count: number };
  const second = amounts[1];
  const sign = negative ? -1 : 1;
  const lineMinor = sign * top.value;
  // A runner-up that only one reading gave, against a winner that several gave, is still kept:
  // the checks may need it.
  const altLineMinor =
    second !== undefined && second.value !== top.value ? sign * second.value : null;
  const numbers = vote(
    lines.flatMap((l) =>
      l.itemNumber === null ? [] : [{ value: l.itemNumber, weight: weight(l) }],
    ),
    (a, b) => a === b,
  );
  const codes = vote(
    lines.flatMap((l) => (l.taxCode === null ? [] : [{ value: l.taxCode, weight: weight(l) }])),
    (a, b) => a === b,
  );
  const quantities = vote(
    lines.map((l) => ({ value: l.quantity, weight: weight(l) })),
    (a, b) => a === b,
  );
  const units = vote(
    lines.flatMap((l) => (l.unitMinor === null ? [] : [{ value: l.unitMinor, weight: weight(l) }])),
    (a, b) => a === b,
  );
  // The name most like the others (the medoid), ties to the longer one.
  const names = lines.map((l) => l.name).filter((n) => key(n) !== '');
  let name = best.name;
  if (names.length > 0) {
    let bestScore = -1;
    for (const [i, n] of names.entries()) {
      let score = 0;
      for (const [j, m] of names.entries()) if (j !== i) score += nameRatio(n, m);
      if (score > bestScore || (score === bestScore && key(n).length > key(name).length)) {
        bestScore = score;
        name = n;
      }
    }
  }
  const sources = new Set<number>();
  for (const l of lines) for (const s of l.sourceLines) sources.add(s);
  return {
    ...best,
    name,
    itemNumber: numbers[0]?.value ?? null,
    quantity: quantities[0]?.value ?? best.quantity,
    unitMinor: units[0]?.value ?? null,
    lineMinor,
    altLineMinor,
    taxCode: codes[0]?.value ?? null,
    confidence: Math.max(...lines.map(weight)),
    sourceLines: best.sourceLines,
    doubtful: lines.every((l) => l.doubtful),
    // The place of the best reading, else of any reading that has one.
    place: best.place ?? lines.find((l) => (l.place ?? null) !== null)?.place ?? null,
  };
}

/**
 * Best monotonic pairing of the lines of `a` with the lines of `b` (each pair alike enough).
 * Returns for each line of `b` the index in `a` it pairs with, or -1.
 */
function pairLines(a: readonly LayoutLine[], b: readonly LayoutLine[]): number[] {
  const n = a.length;
  const m = b.length;
  const score: Float64Array[] = [];
  for (let i = 0; i <= n; i += 1) score.push(new Float64Array(m + 1));
  const sim: Float64Array[] = [];
  for (let i = 0; i < n; i += 1) {
    const row = new Float64Array(m);
    for (let j = 0; j < m; j += 1)
      row[j] = readingSimilarity(a[i] as LayoutLine, b[j] as LayoutLine);
    sim.push(row);
  }
  for (let i = 1; i <= n; i += 1) {
    const row = score[i] as Float64Array;
    const up = score[i - 1] as Float64Array;
    for (let j = 1; j <= m; j += 1) {
      let v = Math.max(up[j] ?? 0, row[j - 1] ?? 0);
      const s = (sim[i - 1] as Float64Array)[j - 1] ?? 0;
      if (s >= LINE_MATCH_MIN) v = Math.max(v, (up[j - 1] ?? 0) + s);
      row[j] = v;
    }
  }
  const out = new Array<number>(m).fill(-1);
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const here = (score[i] as Float64Array)[j] ?? 0;
    if (here === ((score[i - 1] as Float64Array)[j] ?? 0)) i -= 1;
    else if (here === ((score[i] as Float64Array)[j - 1] ?? 0)) j -= 1;
    else {
      out[j - 1] = i - 1;
      i -= 1;
      j -= 1;
    }
  }
  return out;
}

/** Options of `fuseReadings`. */
export interface FuseOptions {
  /**
   * With three readings or more, a line that only one reading has is dropped when it has no item
   * number (noise read as a line). Default true.
   */
  readonly dropLonely?: boolean;
}

/** Most combinations of cell readings tried for one column of the tax table. */
const MAX_COLUMN_TRIES = 64;

/**
 * One value for each cell of a column (each cell's readings, most voted first): the most voted,
 * unless they do not add up to `sum` and exactly one combination of the readings does.
 */
function settleColumn(
  cells: readonly (readonly number[])[],
  sum: number | null,
): (number | null)[] {
  const top = cells.map((c) => c[0] ?? null);
  if (sum === null || top.some((v) => v === null)) return top;
  if ((top as number[]).reduce((a, b) => a + b, 0) === sum) return top;
  let combos: number[][] = [[]];
  for (const c of cells) {
    const next: number[][] = [];
    for (const combo of combos)
      for (const v of c) if (next.length < MAX_COLUMN_TRIES) next.push([...combo, v]);
    combos = next;
  }
  const fits = combos.filter((combo) => combo.reduce((a, b) => a + b, 0) === sum);
  return fits.length === 1 ? (fits[0] as number[]) : top;
}

/** The field values most readings of the totals block gave. */
function voteTotals(all: readonly LayoutTotals[]): LayoutTotals {
  const pick = (get: (t: LayoutTotals) => number | null): number | null =>
    vote(
      all.flatMap((t, k) => {
        const v = get(t);
        return v === null ? [] : [{ value: v, weight: -k }];
      }),
      (a, b) => a === b,
    )[0]?.value ?? null;
  const codes: string[] = [];
  for (const t of all) {
    for (const g of t.taxGroups) if (g.code !== null && !codes.includes(g.code)) codes.push(g.code);
  }
  /** The values of a field of each table row, most voted first. */
  const choices = codes.map((code) => {
    const rows = all.flatMap((t) => t.taxGroups.filter((g) => g.code === code));
    const field = (get: (g: LayoutTaxGroup) => number | null): number[] =>
      vote(
        rows.flatMap((g, k) => {
          const v = get(g);
          return v === null ? [] : [{ value: v, weight: -k }];
        }),
        (a, b) => a === b,
      ).map((t) => t.value);
    return {
      code,
      rate: field((g) => g.rateBasisPoints),
      net: field((g) => g.netMinor),
      tax: field((g) => g.taxMinor),
      gross: field((g) => g.grossMinor),
    };
  });
  const excl = pick((t) => t.totalExclMinor);
  const taxSum = pick((t) => t.taxMinor);
  // Where the readings of a table cell differ, the values whose column adds up to the printed
  // total before tax (or the tax) win, when exactly one way does.
  const nets = settleColumn(
    choices.map((c) => c.net),
    excl,
  );
  const taxes = settleColumn(
    choices.map((c) => c.tax),
    taxSum,
  );
  const groups: LayoutTaxGroup[] = choices.map((c, i) => ({
    code: c.code,
    rateBasisPoints: c.rate[0] ?? null,
    netMinor: nets[i] ?? null,
    taxMinor: taxes[i] ?? null,
    grossMinor: c.gross[0] ?? null,
  }));
  return {
    totalMinor: pick((t) => t.totalMinor),
    totalExclMinor: excl,
    taxMinor: taxSum,
    paymentMinor: pick((t) => t.paymentMinor),
    itemsSold: pick((t) => t.itemsSold),
    savingsMinor: pick((t) => t.savingsMinor),
    couponCount: pick((t) => t.couponCount),
    taxGroups: groups,
  };
}

/**
 * Combines several readings of one photo (the layout reader's result for each) into one page:
 * the lines are paired across the readings, and each paired line gets the values most readings
 * gave (`voteLines`). With one reading, returns it. The first reading's line indexes are kept
 * as `sourceLines` where it has the line.
 */
export function fuseReadings(
  readings: readonly ReceiptLayoutPage[],
  options: FuseOptions = {},
): ReceiptLayoutPage {
  const first = readings[0];
  if (first === undefined) {
    return {
      lines: [],
      totals: voteTotals([]),
      hasEnd: false,
      codedRows: 0,
    };
  }
  if (readings.length === 1) return first;
  // The reading with the most lines leads; the others join its groups or add their own.
  const lead = readings.reduce((b, r) => (r.lines.length > b.lines.length ? r : b), first);
  const leadIndex = readings.indexOf(lead);
  let groups: Member[][] = lead.lines.map((line) => [{ line, reading: leadIndex }]);
  readings.forEach((reading, r) => {
    if (r === leadIndex) return;
    const reps = groups.map((g) => voteLines(g.map((m) => m.line)));
    const pairs = pairLines(reps, reading.lines);
    const next: Member[][] = [];
    let gi = 0;
    reading.lines.forEach((line, j) => {
      const at = pairs[j] ?? -1;
      if (at < 0) {
        // Not in the groups: a new group after the groups already passed.
        next.push([{ line, reading: r }]);
        return;
      }
      for (; gi < at; gi += 1) next.push(groups[gi] as Member[]);
      next.push([...(groups[at] as Member[]), { line, reading: r }]);
      gi = at + 1;
    });
    for (; gi < groups.length; gi += 1) next.push(groups[gi] as Member[]);
    groups = next;
  });
  const dropLonely = options.dropLonely !== false && readings.length >= 3;
  const lines: LayoutLine[] = [];
  for (const g of groups) {
    if (dropLonely && g.length === 1 && g[0]?.line.itemNumber === null) continue;
    lines.push(voteLines(g.map((m) => m.line)));
  }
  // Coupons point at the item above them again.
  let lastItem = -1;
  const linked = lines.map((line, i) => {
    if (line.lineMinor >= 0) {
      lastItem = i;
      return { ...line, discountOf: null };
    }
    return { ...line, discountOf: lastItem >= 0 ? lastItem : null };
  });
  return {
    lines: linked,
    totals: voteTotals(readings.map((r) => r.totals)),
    hasEnd: readings.some((r) => r.hasEnd),
    codedRows: Math.max(...readings.map((r) => r.codedRows)),
    // Every reading is of the same paper: the first one that knows gives the size and the end.
    aspect: readings.find((r) => (r.aspect ?? null) !== null)?.aspect ?? null,
    totalsEnd: readings.find((r) => (r.totalsEnd ?? null) !== null)?.totalsEnd ?? null,
  };
}
