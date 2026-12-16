/*
 * Word helpers of the receipt text parser: splitting a row into words, the folded form of a word
 * for keyword matching, and a bounded edit distance. All loops are over one row of at most
 * `SCAN_TEXT_MAX_LINE_LENGTH` characters.
 */

/** Operator characters of a quantity form (`2 x 3.50`, `2 @ 3.50`). */
export const OPERATORS = new Set(['x', 'X', '×', '@']);

/** True for an ASCII digit. */
export function isDigit(ch: string | undefined): boolean {
  return ch !== undefined && ch >= '0' && ch <= '9';
}

/** True for an ASCII upper case letter. */
export function isUpper(ch: string | undefined): boolean {
  return ch !== undefined && ch >= 'A' && ch <= 'Z';
}

/** True when the text holds only digits, separators, and currency marks, with a digit. */
function numericish(text: string): boolean {
  let digit = false;
  for (const ch of text) {
    if (isDigit(ch)) digit = true;
    else if (ch !== '.' && ch !== ',' && ch !== '$' && ch < '\u0080') return false;
  }
  return digit;
}

/**
 * Splits a row into words at spaces, and splits an operator glued to numbers (`2x`, `x2`,
 * `2@3.50`, `3.50x2`) into its own word. A word like `Xmas` or `box` stays whole.
 */
export function splitWords(text: string): string[] {
  const out: string[] = [];
  for (const word of text.split(' ')) {
    if (word === '') continue;
    let at = -1;
    for (let i = 0; i < word.length; i += 1) {
      if (OPERATORS.has(word[i] ?? '')) {
        at = i;
        break;
      }
    }
    if (at < 0 || word.length === 1) {
      out.push(word);
      continue;
    }
    const left = word.slice(0, at);
    const right = word.slice(at + 1);
    const leftOk = left === '' || numericish(left);
    const rightOk = right === '' || numericish(right);
    if (leftOk && rightOk && (left !== '' || right !== '')) {
      if (left !== '') out.push(left);
      out.push(word[at] ?? 'x');
      if (right !== '') out.push(right);
    } else out.push(word);
  }
  return out;
}

/** OCR noise folded for keyword matching: digits and letters that OCR swaps read as one. */
const FOLD: Readonly<Record<string, string>> = {
  '0': 'o',
  '1': 'l',
  i: 'l',
  '|': 'l',
  '5': 's',
  '8': 'b',
  $: 's',
};

/**
 * Folded words of a text for keyword matching: lower case, OCR swaps folded (`T0TAL` and
 * `TOTA1` read as `total`), every other character a word break.
 */
export function foldWords(text: string): string[] {
  const out: string[] = [];
  let word = '';
  for (const raw of text.toLowerCase()) {
    const ch = FOLD[raw] ?? raw;
    if (ch >= 'a' && ch <= 'z') word += ch;
    else if (word !== '') {
      out.push(word);
      word = '';
    }
  }
  if (word !== '') out.push(word);
  return out;
}

/** Plain lower case words of a text (letters only), for unit and modifier words. */
export function letterWords(text: string): string[] {
  const out: string[] = [];
  let word = '';
  for (const ch of text.toLowerCase()) {
    if (ch >= 'a' && ch <= 'z') word += ch;
    else if (word !== '') {
      out.push(word);
      word = '';
    }
  }
  if (word !== '') out.push(word);
  return out;
}

/** True when the edit distance of `a` and `b` is at most 1. Linear. */
export function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < la && j < lb) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
      continue;
    }
    edits += 1;
    if (edits > 1) return false;
    if (la > lb) i += 1;
    else if (lb > la) j += 1;
    else {
      i += 1;
      j += 1;
    }
  }
  return edits + (la - i) + (lb - j) <= 1;
}

/** Counts letters (A to Z, any case, and letters beyond ASCII). */
export function letterCount(text: string): number {
  let n = 0;
  for (const ch of text) {
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) n += 1;
    else if (ch > '¿' && ch.toLowerCase() !== ch.toUpperCase()) n += 1;
  }
  return n;
}

/** Counts ASCII digits. */
export function digitCount(text: string): number {
  let n = 0;
  for (const ch of text) if (isDigit(ch)) n += 1;
  return n;
}

/** True for a word with no letter and no digit. */
export function isPunctuation(word: string): boolean {
  return letterCount(word) === 0 && digitCount(word) === 0;
}

/** The lower of two confidences, where null is unknown. */
export function lowerConfidence(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.min(a, b);
}
