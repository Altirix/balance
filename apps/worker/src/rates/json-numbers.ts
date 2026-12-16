/**
 * Keeps JSON numbers as the text the provider sent. `JSON.parse` turns `1.10` into the float 1.1
 * and `0.1234567890123` into a float that prints differently, so a rate would change digits on
 * a round trip. This scanner puts every number token that is outside a string in quotes; then
 * `JSON.parse` yields strings with the exact digits. Strings are copied as they are. Input that
 * is not valid JSON stays invalid and `JSON.parse` throws.
 */
const NUMBER = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;

/** The index after the string that opens at `start`, honouring backslash escapes. */
function afterString(text: string, start: number): number {
  let i = start + 1;
  while (i < text.length && text.charCodeAt(i) !== 0x22) {
    i += text.charCodeAt(i) === 0x5c ? 2 : 1;
  }
  return i + 1;
}

/** The number token at `i`, or null when the text there is not one. */
function numberAt(text: string, i: number): string | null {
  const ch = text.charCodeAt(i);
  if (ch !== 0x2d && !(ch >= 0x30 && ch <= 0x39)) return null;
  NUMBER.lastIndex = i;
  return NUMBER.exec(text)?.[0] ?? null;
}

/** Returns `text` with every number token in quotes. */
export function quoteNumbers(text: string): string {
  const parts: string[] = [];
  let copyFrom = 0;
  let i = 0;
  while (i < text.length) {
    if (text.charCodeAt(i) === 0x22) {
      i = afterString(text, i);
      continue;
    }
    const token = numberAt(text, i);
    if (token === null) {
      i += 1;
      continue;
    }
    parts.push(text.slice(copyFrom, i), `"${token}"`);
    i += token.length;
    copyFrom = i;
  }
  parts.push(text.slice(copyFrom));
  return parts.join('');
}

/** Parses JSON with every number as a string of its exact source text. Throws on invalid JSON. */
export function parseJsonKeepingNumbers(text: string): unknown {
  return JSON.parse(quoteNumbers(text));
}

const EXPONENT_FORM = /^(-?)(0|[1-9][0-9]*)(?:\.([0-9]+))?[eE]([+-]?[0-9]+)$/;
/** Largest exponent that `plainDecimal` expands. A larger one is left as written (and refused later). */
const MAX_EXPANDED_EXPONENT = 40;

/**
 * Writes a number token in exponent form (`3.8749e-05`) as a plain decimal (`0.000038749`) by
 * moving the digits, not by arithmetic, so no digit changes and no float is involved. A token
 * without an exponent, or with an exponent beyond `MAX_EXPANDED_EXPONENT`, is returned as it is.
 * Frankfurter v2 can write a rate under 0.0001 in exponent form (its changelog lists plain
 * decimals for that as a change), and the `Rate` schema accepts plain decimals only.
 */
export function plainDecimal(token: string): string {
  const m = EXPONENT_FORM.exec(token);
  if (m === null) return token;
  const [, sign = '', whole = '0', fraction = '', exponentText = '0'] = m;
  const exponent = Number(exponentText);
  if (Math.abs(exponent) > MAX_EXPANDED_EXPONENT) return token;
  const digits = whole + fraction;
  const point = whole.length + exponent;
  let out: string;
  if (point <= 0) out = `0.${'0'.repeat(-point)}${digits}`;
  else if (point >= digits.length) out = digits + '0'.repeat(point - digits.length);
  else out = `${digits.slice(0, point)}.${digits.slice(point)}`;
  // Leading zeros that the digit shift left in front of the whole part go; no other digit does.
  return `${sign}${out.replace(/^0+(?=[0-9])/, '')}`;
}
