import type { LayoutLine } from './layout-types';

/*
 * How alike two readings of a receipt line are (D33): the fields of the coded layout compared
 * one by one, with the OCR misreads of a long receipt in mind. Used to join photos (merge.ts),
 * and to pair the readings of one photo (fuse.ts). Pure.
 */

/** Similarity of two lines needed for a match. */
export const LINE_MATCH_MIN = 2.5;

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
