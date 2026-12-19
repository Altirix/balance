/*
 * How alike two item names are, with the OCR misreads of a receipt in mind: used by the receipt
 * reader to join photos and readings, and by the repeat finder of the ledger. Pure.
 */

/** Letters and digits of a name, upper case. */
export function key(text: string): string {
  let out = '';
  for (const ch of text.toUpperCase()) {
    if ((ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9')) out += ch;
  }
  return out;
}

/**
 * The last row of the edit distance table of `a` against `b`: entry j is the fewest edits that
 * turn `a` into `b[0, j)`, or, when `anyStart` is true, into a part of `b` that ends at j (a
 * start anywhere in `b` is free). Two rows of typed integers, swapped: no garbage per cell.
 */
function lastRow(a: string, b: string, anyStart: boolean): Int32Array {
  let prev = new Int32Array(b.length + 1);
  let cur = new Int32Array(b.length + 1);
  if (!anyStart) for (let j = 0; j <= b.length; j += 1) prev[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    cur[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j += 1) {
      const sub = (prev[j - 1] ?? 0) + (ca === b.charCodeAt(j - 1) ? 0 : 1);
      cur[j] = Math.min(sub, (prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1);
    }
    const done = prev;
    prev = cur;
    cur = done;
  }
  return prev;
}

/** Edit distance, bounded by the short strings of a receipt. */
export function distance(a: string, b: string): number {
  if (a === b) return 0;
  return lastRow(a, b, false)[b.length] ?? 0;
}

/** Fewest edits that turn `short` into some part of `long` (a semi-global edit distance). */
function partDistance(short: string, long: string): number {
  let best = short.length;
  for (const d of lastRow(short, long, true)) best = Math.min(best, d);
  return best;
}

/** A name part this long or longer may stand for the whole name (noise or a cut at the edge). */
const NAME_PART_MIN = 6;
/** The score of a name that is exactly a part of the other: a part match is never certain. */
const PART_MAX = 0.9;

/** 0 to 1: how alike two names are. A name read with noise around it is like the clean one. */
export function nameRatio(a: string, b: string): number {
  const ka = key(a);
  const kb = key(b);
  const long = Math.max(ka.length, kb.length);
  if (long === 0) return 0;
  const whole = 1 - distance(ka, kb) / long;
  const [s, l] = ka.length <= kb.length ? [ka, kb] : [kb, ka];
  // A part match scores at most 0.9, so it can only win below that.
  if (s.length < NAME_PART_MIN || whole >= PART_MAX) return whole;
  return Math.max(whole, PART_MAX - partDistance(s, l) / s.length);
}
