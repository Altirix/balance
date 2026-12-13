import { SCAN_MAX_AMOUNT_TEXT_LENGTH, SCAN_MAX_QUANTITY } from '@balance/schema';
import { parseDecimalMinor } from '../../import/decimal';
import { isCurrencyCode } from '../../money/currency';
import { isDigit, isUpper } from './words';

/*
 * Amounts in OCR text (04 Algorithms section 3.10). Every function here reads one word or a few
 * words of at most `SCAN_MAX_AMOUNT_TEXT_LENGTH` characters with plain loops (no regular
 * expression that can backtrack), so the work for one row is bounded by the row length.
 * Decimal text becomes minor units through `parseDecimalMinor` (integer maths, no float).
 */

/** An amount read from OCR text. */
export interface TextAmount {
  /** Signed minor units. */
  readonly minor: number;
  /** True when OCR letters were read as digits (`O` as 0, ...). */
  readonly corrected: boolean;
  /** An ISO 4217 code printed with the amount, or of an unambiguous symbol. */
  readonly code: string | null;
}

/** Currency symbols that may stand before or after an amount. */
const SYMBOLS = new Set([
  '$',
  '£', // pound
  '€', // euro
  '¥', // yen and yuan
  '￥', // full-width yen
  '円', // yen (kanji)
  '₹', // rupee
  '₩', // won
  '₽', // rouble
  '₺', // lira
  '₪', // shekel
  '₫', // dong
  '฿', // baht
  '₱', // peso
  '₦', // naira
  '₴', // hryvnia
  '₸', // tenge
  '₡', // colon
  '₲', // guarani
  '₵', // cedi
  '₭', // kip
  '₮', // tugrik
  '₼', // manat
  '₾', // lari
]);

/** Symbols that name one currency. `$` and the yen sign do not. */
const SYMBOL_CODES: Readonly<Record<string, string>> = {
  '£': 'GBP',
  '€': 'EUR',
  円: 'JPY',
  '₹': 'INR',
};

/** Letters that OCR gives for digits, read as digits only inside a number. */
const CONFUSABLE: Readonly<Record<string, string>> = {
  O: '0',
  o: '0',
  D: '0',
  l: '1',
  I: '1',
  i: '1',
  '|': '1',
  S: '5',
  s: '5',
  B: '8',
};

function hasDigit(text: string): boolean {
  for (const ch of text) if (isDigit(ch)) return true;
  return false;
}

function isLetter(ch: string | undefined): boolean {
  return ch !== undefined && ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z'));
}

/** True when the word is a 3-letter upper case ISO 4217 code. */
function isCodeWord(word: string): boolean {
  return (
    word.length === 3 &&
    isUpper(word[0]) &&
    isUpper(word[1]) &&
    isUpper(word[2]) &&
    isCurrencyCode(word)
  );
}

/**
 * A word that is only a currency mark: a symbol, a code, or letters and `$` (`US$`). Returns
 * the code it names (or null for an unnamed symbol), or undefined when the word is no mark.
 */
function currencyWord(word: string): string | null | undefined {
  if (SYMBOLS.has(word)) return SYMBOL_CODES[word] ?? null;
  if (isCodeWord(word)) return word;
  if (word.length >= 2 && word.length <= 4 && word.endsWith('$')) {
    for (let i = 0; i < word.length - 1; i += 1) if (!isUpper(word[i])) return undefined;
    return null;
  }
  return undefined;
}

/** A single upper case letter, `*`, `**`, or `#`: a tax or offer flag after a price. */
function isFlagWord(word: string): boolean {
  if (word.length === 1) return isUpper(word) || word === '*' || word === '#';
  return word === '**';
}

/** A rate word such as `20%` or `5.5%`: a VAT column printed after the line amount. */
export function isRateWord(word: string): boolean {
  if (word.length < 2 || word.length > 6 || !word.endsWith('%')) return false;
  let digits = 0;
  for (const ch of word.slice(0, -1)) {
    if (isDigit(ch)) digits += 1;
    else if (ch !== '.' && ch !== ',') return false;
  }
  return digits > 0;
}

/** Length of the currency prefix at the start of `s` (symbol, `US$`, or a code before a digit). */
function prefixLength(s: string): { length: number; code: string | null } {
  const first = s[0] ?? '';
  if (SYMBOLS.has(first)) return { length: 1, code: SYMBOL_CODES[first] ?? null };
  // Letters then `$`: `US$`, `A$`, `NZ$`.
  let i = 0;
  while (i < 3 && isUpper(s[i])) i += 1;
  if (i > 0 && s[i] === '$') return { length: i + 1, code: null };
  if (s.length > 3 && isCodeWord(s.slice(0, 3)) && !isLetter(s[3])) {
    return { length: 3, code: s.slice(0, 3) };
  }
  return { length: 0, code: null };
}

/** Length of a currency suffix at the end of `s` (symbol or code after the number). */
function suffixLength(s: string): { length: number; code: string | null } {
  const last = s[s.length - 1] ?? '';
  if (SYMBOLS.has(last)) return { length: 1, code: SYMBOL_CODES[last] ?? null };
  if (s.length > 3 && isCodeWord(s.slice(-3)) && !isLetter(s[s.length - 4])) {
    return { length: 3, code: s.slice(-3) };
  }
  return { length: 0, code: null };
}

/** What may follow the digits in one word: nothing, `-`, one flag letter, `*`, or `#`, or `-` and a flag. */
function suffixOk(rest: string): { ok: boolean; negative: boolean } {
  let s = rest;
  let negative = false;
  if (s.endsWith('-')) {
    negative = true;
    s = s.slice(0, -1);
  } else if (s.length === 2 && s[0] === '-') {
    // `4.50-Z`: a minus, then the tax code.
    negative = true;
    s = s.slice(1);
  }
  if (s === '' || s === '**') return { ok: true, negative };
  if (s.length === 1 && (isLetter(s) || s === '*' || s === '#')) return { ok: true, negative };
  return { ok: false, negative };
}

/** The digits of a number (confusable letters mapped) and where its separators are. */
interface NumberParts {
  readonly digits: string;
  readonly real: number;
  readonly confused: number;
  readonly seps: readonly { at: number; ch: string }[];
}

/** Splits a number into digits and separators, or null for another character. */
function numberParts(num: string): NumberParts | null {
  let digits = '';
  let real = 0;
  let confused = 0;
  const seps: { at: number; ch: string }[] = [];
  for (let i = 0; i < num.length; i += 1) {
    const ch = num[i] ?? '';
    if (ch === '.' || ch === ',') {
      // Not at an end, and not two separators in a row.
      const bad = i === 0 || i === num.length - 1 || seps[seps.length - 1]?.at === digits.length;
      if (bad) return null;
      seps.push({ at: digits.length, ch });
      continue;
    }
    const digit = isDigit(ch) ? ch : CONFUSABLE[ch];
    if (digit === undefined) return null;
    digits += digit;
    if (isDigit(ch)) real += 1;
    else confused += 1;
  }
  return { digits, real, confused, seps };
}

/**
 * The decimal mark of a number: the last separator, followed by exactly `exponent` digits. With
 * `exponent` 0, a mark followed by `00`. Undefined for none, null when the number is invalid.
 */
function decimalMark(
  parts: NumberParts,
  exponent: number,
  marks: readonly string[],
): { at: number; ch: string } | undefined | null {
  const last = parts.seps[parts.seps.length - 1];
  const after = last === undefined ? -1 : parts.digits.length - last.at;
  if (exponent > 0) {
    if (last === undefined || after !== exponent || !marks.includes(last.ch)) return null;
    return last;
  }
  if (last === undefined || after !== 2 || !marks.includes(last.ch)) return undefined;
  return parts.digits.slice(last.at) === '00' ? last : null;
}

/** The grouping separators are all one other character and group 3 digits. */
function groupsOk(
  grouping: readonly { at: number; ch: string }[],
  decimal: { at: number; ch: string } | undefined,
  intEnd: number,
): boolean {
  let prevAt = 0;
  for (let g = 0; g < grouping.length; g += 1) {
    const sep = grouping[g] as { at: number; ch: string };
    if (sep.ch === decimal?.ch || grouping[0]?.ch !== sep.ch) return false;
    const size = sep.at - prevAt;
    if (g === 0 ? size < 1 || size > 3 : size !== 3) return false;
    prevAt = sep.at;
  }
  return grouping.length === 0 || intEnd - prevAt === 3;
}

/**
 * Reads the digits and separators of a number. The last separator followed by exactly
 * `exponent` digits is the decimal mark (it must be one of `marks`). Other separators must all be
 * the same other character and group 3 digits. With `exponent` 0, a mark followed by `00` is
 * allowed and dropped. Confusable letters count as digits if there are no more of them than real
 * digits. Returns minor units (positive) or null.
 */
function readNumber(
  num: string,
  exponent: number,
  marks: readonly string[],
): { minor: number; corrected: boolean } | null {
  const parts = numberParts(num);
  if (parts === null || parts.real === 0 || parts.confused > parts.real) return null;
  const decimal = decimalMark(parts, exponent, marks);
  if (decimal === null) return null;
  const { digits, seps } = parts;
  const grouping = decimal === undefined ? seps : seps.slice(0, -1);
  const intEnd = decimal === undefined ? digits.length : decimal.at;
  if (!groupsOk(grouping, decimal, intEnd)) return null;
  const whole = digits.slice(0, intEnd);
  const fraction = decimal === undefined ? '' : digits.slice(intEnd);
  const text = fraction === '' || exponent === 0 ? whole : `${whole}.${fraction}`;
  const read = parseDecimalMinor(text, exponent);
  return read.ok ? { minor: read.value, corrected: parts.confused > 0 } : null;
}

function isNumberChar(ch: string): boolean {
  return isDigit(ch) || ch === '.' || ch === ',' || CONFUSABLE[ch] !== undefined;
}

/** A word with its sign and currency marks taken off. */
interface Marked {
  readonly s: string;
  readonly negative: boolean;
  readonly code: string | null;
}

/** Up to two leading marks: a sign and a currency, in either order. */
function stripLeading(word: Marked): Marked {
  let { s, negative, code } = word;
  for (let round = 0; round < 2; round += 1) {
    if (s.startsWith('-')) {
      negative = true;
      s = s.slice(1);
    } else if (s.startsWith('+')) {
      s = s.slice(1);
    }
    const prefix = prefixLength(s);
    if (prefix.length > 0) {
      code = prefix.code ?? code;
      s = s.slice(prefix.length);
    } else if ((s[0] === 'S' || s[0] === 's') && isDigit(s[1]) && round === 0) {
      // OCR reads `$` as `S`. A leading S before a digit is the dollar sign.
      s = s.slice(1);
    }
  }
  return { s, negative, code };
}

/** A currency mark at the end, and a minus before it. */
function stripTrailing(word: Marked): Marked {
  const suffix = suffixLength(word.s);
  if (suffix.length === 0) return word;
  const s = word.s.slice(0, word.s.length - suffix.length);
  const code = suffix.code ?? word.code;
  return s.endsWith('-')
    ? { s: s.slice(0, -1), negative: true, code }
    : { s, negative: word.negative, code };
}

/** The sign and currency marks of a word taken off. */
function stripMarks(word: string): Marked {
  const parens = word.length > 2 && word.startsWith('(') && word.endsWith(')');
  const start: Marked = parens
    ? { s: word.slice(1, -1), negative: true, code: null }
    : { s: word, negative: false, code: null };
  return stripTrailing(stripLeading(start));
}

/**
 * Reads one word as an amount: `12.50`, `$12.50`, `12,50EUR`, `(3.00)`, `-1.00`, `1.00-`,
 * `12.50A`, `1,234.50`, `l2.5O`. Returns null for anything else (a percent, a date, a code).
 */
export function parseAmountWord(
  word: string,
  exponent: number,
  marks: readonly string[],
): TextAmount | null {
  if (word.length === 0 || word.length > SCAN_MAX_AMOUNT_TEXT_LENGTH) return null;
  const { s, negative, code } = stripMarks(word);
  let run = 0;
  while (run < s.length && isNumberChar(s[run] ?? '')) run += 1;
  // The longest start of the run that reads as a number and leaves a valid suffix.
  for (let cut = run; cut >= 1; cut -= 1) {
    const rest = suffixOk(s.slice(cut));
    const read = rest.ok ? readNumber(s.slice(0, cut), exponent, marks) : null;
    if (read === null) continue;
    const isNegative = negative || rest.negative;
    return {
      minor: isNegative && read.minor !== 0 ? -read.minor : read.minor,
      corrected: read.corrected,
      code,
    };
  }
  return null;
}

/** The amount at the end of a row, and the index of its first word. */
export interface TrailingAmount {
  readonly amount: TextAmount;
  /** Index of the first word of the amount (currency and sign words included). */
  readonly start: number;
}

/**
 * Skips up to 3 trailing flag, sign, rate, or currency words. Returns the index of the last word
 * left, and the sign and currency that the skipped words give.
 */
function skipTrailing(words: readonly string[]): {
  j: number;
  negative: boolean;
  code: string | null;
} {
  let j = words.length - 1;
  let negative = false;
  let code: string | null = null;
  for (let skipped = 0; j >= 0 && skipped < 3; skipped += 1) {
    const w = words[j] ?? '';
    // A flag letter after a price, or a VAT rate column after it (D4: `1.00 20%`).
    if (w === '-') negative = true;
    else if (!isFlagWord(w) && !isRateWord(w)) {
      const mark = currencyWord(w);
      if (mark === undefined) break;
      code = mark ?? code;
    }
    j -= 1;
  }
  return { j, negative, code };
}

/** The words `prev` and `word` are one number split by a stray space (`12 .50`, `12, 50`). */
function splitNumber(prev: string, word: string): boolean {
  // The left part must hold a real digit; its last character may be an OCR letter (`12B .50`).
  const lastLeft = prev[prev.length - 1] ?? '';
  const leftNumber = (isDigit(lastLeft) || CONFUSABLE[lastLeft] !== undefined) && hasDigit(prev);
  return (
    ((word.startsWith('.') || word.startsWith(',')) && leftNumber) ||
    ((prev.endsWith('.') || prev.endsWith(',')) && isDigit(word[0]) && hasDigit(prev))
  );
}

/** The amount of word `j`, joined with the word before it when a space split it. */
function amountAt(
  words: readonly string[],
  j: number,
  exponent: number,
  marks: readonly string[],
): { amount: TextAmount; start: number } | null {
  const word = words[j] ?? '';
  const amount = parseAmountWord(word, exponent, marks);
  if (amount !== null) return { amount, start: j };
  if (j < 1) return null;
  const prev = words[j - 1] ?? '';
  if (!splitNumber(prev, word)) return null;
  const joined = parseAmountWord(prev + word, exponent, marks);
  return joined === null ? null : { amount: joined, start: j - 1 };
}

/**
 * Finds the amount at the end of a row of words. Skips up to 3 trailing flag, sign, or currency
 * words (`12.50 A`, `12.50 -`, `12.50 EUR`). Joins a number split by a stray space (`12 .50`,
 * `12, 50`). Takes a currency or sign word before it (`$ 12.50`, `- 1.00`).
 */
export function trailingAmount(
  words: readonly string[],
  exponent: number,
  marks: readonly string[],
): TrailingAmount | null {
  const skipped = skipTrailing(words);
  if (skipped.j < 0) return null;
  const found = amountAt(words, skipped.j, exponent, marks);
  if (found === null) return null;
  const { amount } = found;
  let { start } = found;
  let { negative, code } = skipped;
  const mark = start > 0 ? currencyWord(words[start - 1] ?? '') : undefined;
  if (mark !== undefined) {
    code = mark ?? code;
    start -= 1;
  }
  if (words[start - 1] === '-') {
    negative = true;
    start -= 1;
  }
  const minor = negative && amount.minor > 0 ? -amount.minor : amount.minor;
  return { amount: { minor, corrected: amount.corrected, code: amount.code ?? code }, start };
}

/** A number with one decimal (`1.5`, `12,3`): the left part of a split amount. */
const SHORT_DECIMAL = /^-?\d{1,5}[.,]\d$/;

/** A money word with two decimals (`12.50`, `-1,234.50`, `3.49A`), as whole minor units. */
function twoDecimalMinor(word: string): number | null {
  const w = word.replace(/[A-Z*#]$/, '');
  if (!/^-?\d[\d.,]*[.,]\d\d$/.test(w)) return null;
  return Number(w.replace(/\D/g, ''));
}

/**
 * The words with a last digit split off a money amount joined again (`1.5 8` to `1.58`): the
 * reader sets such a gap inside a number of a screenshot (13.6). Only for two decimal places,
 * and only one digit after a number with one decimal. In a row with no other amount, only the
 * amount at the end of the row is joined. In a row with other amounts the gap may part two
 * columns, so a split number is joined only when the row confirms it: the joined amount equals
 * another amount of the row (`1x 3.49 3.4 9 Z`, `8.00 -8.0 0 Z`), or it is zero at the end of
 * the row (`VAT 0% 25.80 0.0 0`).
 */
export function joinSplitDecimals(words: readonly string[], exponent: number): string[] {
  if (exponent !== 2) return [...words];
  const amounts = words.map(twoDecimalMinor).filter((m): m is number => m !== null);
  const out: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i] ?? '';
    if (joinsNext(words, i, amounts)) {
      out.push(w + (words[i + 1] ?? ''));
      i += 1;
    } else out.push(w);
  }
  return out;
}

/** Word `i` is a split amount and the digit after it is its last digit. */
function joinsNext(words: readonly string[], i: number, amounts: readonly number[]): boolean {
  const w = words[i] ?? '';
  const next = words[i + 1] ?? '';
  if (!SHORT_DECIMAL.test(w) || next.length !== 1 || !isDigit(next)) return false;
  // Only the amount at the end of the row, or before one code letter.
  const rest = words.length - (i + 2);
  const last = rest === 0 || (rest === 1 && isFlagWord(words[i + 2] ?? ''));
  const minor = Number((w + next).replace(/\D/g, ''));
  return amounts.length === 0 ? last : amounts.includes(minor) || (last && minor === 0);
}

/** A whole quantity from 1 to `SCAN_MAX_QUANTITY` written as 1 or 2 digits, or null. */
export function quantityWord(word: string): number | null {
  if (word.length < 1 || word.length > 2 || !isDigit(word[0])) return null;
  if (word.length === 2 && !isDigit(word[1])) return null;
  const n = Number(word);
  return n >= 1 && n <= SCAN_MAX_QUANTITY ? n : null;
}

/**
 * A weight such as `0.452`, `0.452kg`, `1,2 lb`, or `452g` in thousandths of the weight unit
 * (grams for `g`), or null. `units` are the weight unit words of the locale.
 */
export function weightWord(
  word: string,
  units: readonly string[],
): { milli: number; unitGiven: boolean } | null {
  const lower = word.toLowerCase();
  const unit = units.find(
    (u) =>
      lower.length > u.length && lower.endsWith(u) && isDigit(lower[lower.length - u.length - 1]),
  );
  const s = unit === undefined ? lower : lower.slice(0, -unit.length);
  const unitGiven = unit !== undefined;
  if (s.length === 0 || s.length > 12) return null;
  for (const ch of s) if (!isDigit(ch) && ch !== '.' && ch !== ',') return null;
  if (unit === 'g') {
    const read = parseDecimalMinor(s, 0);
    return read.ok && read.value > 0 ? { milli: read.value, unitGiven } : null;
  }
  const sep = Math.max(s.indexOf('.'), s.indexOf(','));
  if (sep < 0 && !unitGiven) return null;
  const read = parseDecimalMinor(s.replace(',', '.'), 3);
  return read.ok && read.value > 0 ? { milli: read.value, unitGiven } : null;
}
