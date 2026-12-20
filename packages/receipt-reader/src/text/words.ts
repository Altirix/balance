/*
 * Word helpers of the receipt text parser. Every regular expression here is linear (no nested
 * quantifier), and each runs over one row of at most `SCAN_TEXT_MAX_LINE_LENGTH` characters (R10).
 */

export const OPERATORS = new Set(['x', 'X', '×', '@']);

export const isDigit = (ch: string | undefined): boolean =>
  ch !== undefined && ch >= '0' && ch <= '9';

export const isUpper = (ch: string | undefined): boolean =>
  ch !== undefined && ch >= 'A' && ch <= 'Z';

export const isLower = (ch: string | undefined): boolean =>
  ch !== undefined && ch >= 'a' && ch <= 'z';

const numericish = (text: string): boolean =>
  /^[\d.,$\u0080-\uffff]*$/.test(text) && /\d/.test(text);

/**
 * Splits a row into words at spaces, and splits an operator glued to numbers (`2x`, `x2`,
 * `2@3.50`, `3.50x2`) into its own word. A word like `Xmas` or `box` stays whole.
 */
export function splitWords(text: string): string[] {
  const out: string[] = [];
  for (const word of text.split(' ')) {
    if (word === '') continue;
    const at = [...word].findIndex((ch) => OPERATORS.has(ch));
    const left = word.slice(0, at);
    const right = word.slice(at + 1);
    const split =
      at >= 0 &&
      word.length > 1 &&
      (left === '' || numericish(left)) &&
      (right === '' || numericish(right));
    if (split) out.push(...[left, word[at] ?? 'x', right].filter((w) => w !== ''));
    else out.push(word);
  }
  return out;
}

const FOLD: Readonly<Record<string, string>> = {
  '0': 'o',
  '1': 'l',
  i: 'l',
  '|': 'l',
  '5': 's',
  '8': 'b',
  $: 's',
};

/** Lower case words for keyword matching, OCR swaps folded (`T0TAL` and `TOTA1` read `total`). */
export function foldWords(text: string): string[] {
  const folded = [...text.toLowerCase()].map((ch) => FOLD[ch] ?? ch).join('');
  return folded.match(/[a-z]+/g) ?? [];
}

export const letterWords = (text: string): string[] => text.toLowerCase().match(/[a-z]+/g) ?? [];

/** True when the edit distance of `a` and `b` is at most 1. Linear. */
export function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  const rest = (x: string, y: string): boolean => a.slice(i + x.length) === b.slice(i + y.length);
  return rest('', '') || rest('.', '.') || rest('.', '') || rest('', '.');
}

/** Letters A to Z in any case, and letters beyond ASCII. */
export function letterCount(text: string): number {
  let n = 0;
  for (const ch of text) {
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) n += 1;
    else if (ch > '¿' && ch.toLowerCase() !== ch.toUpperCase()) n += 1;
  }
  return n;
}

export const digitCount = (text: string): number => text.replace(/\D/g, '').length;

export const isPunctuation = (word: string): boolean =>
  letterCount(word) === 0 && digitCount(word) === 0;

export function lowerConfidence(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  return b === null ? a : Math.min(a, b);
}
