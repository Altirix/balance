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
