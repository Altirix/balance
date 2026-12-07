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
export function currencyWord(word: string): string | null | undefined {
  if (SYMBOLS.has(word)) return SYMBOL_CODES[word] ?? null;
  if (isCodeWord(word)) return word;
  if (word.length >= 2 && word.length <= 4 && word.endsWith('$')) {
    for (let i = 0; i < word.length - 1; i += 1) if (!isUpper(word[i])) return undefined;
    return null;
  }
  return undefined;
}

/** A single upper case letter, `*`, `**`, or `#`: a tax or offer flag after a price. */
export function isFlagWord(word: string): boolean {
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
  let digits = '';
  let real = 0;
  let confused = 0;
  const seps: { at: number; ch: string }[] = [];
  for (let i = 0; i < num.length; i += 1) {
    const ch = num[i] ?? '';
    if (isDigit(ch)) {
      digits += ch;
      real += 1;
    } else if (ch === '.' || ch === ',') {
      if (i === 0 || i === num.length - 1) return null;
      const prev = seps[seps.length - 1];
      if (prev !== undefined && prev.at === digits.length) return null; // two separators in a row
      seps.push({ at: digits.length, ch });
    } else {
      const mapped = CONFUSABLE[ch];
      if (mapped === undefined) return null;
      digits += mapped;
      confused += 1;
    }
  }
  if (real === 0 || confused > real) return null;
  let decimal: { at: number; ch: string } | undefined;
  let grouping = seps;
  const last = seps[seps.length - 1];
  if (exponent > 0) {
    if (last === undefined || digits.length - last.at !== exponent) return null;
    if (!marks.includes(last.ch)) return null;
    decimal = last;
    grouping = seps.slice(0, -1);
  } else if (last !== undefined && digits.length - last.at === 2 && marks.includes(last.ch)) {
    if (digits.slice(last.at) !== '00') return null;
    decimal = last;
    grouping = seps.slice(0, -1);
  }
  const intEnd = decimal === undefined ? digits.length : decimal.at;
  let prevAt = 0;
  for (let g = 0; g < grouping.length; g += 1) {
    const sep = grouping[g];
    if (sep === undefined) return null;
    if (decimal !== undefined && sep.ch === decimal.ch) return null;
    if (grouping[0]?.ch !== sep.ch) return null;
    const size = sep.at - prevAt;
    if (g === 0 ? size < 1 || size > 3 : size !== 3) return null;
    prevAt = sep.at;
  }
  if (grouping.length > 0 && intEnd - prevAt !== 3) return null;
  const whole = digits.slice(0, intEnd);
  const fraction = decimal === undefined ? '' : digits.slice(intEnd);
  const text = fraction === '' || exponent === 0 ? whole : `${whole}.${fraction}`;
  const read = parseDecimalMinor(text, exponent);
  return read.ok ? { minor: read.value, corrected: confused > 0 } : null;
}

function isNumberChar(ch: string): boolean {
  return isDigit(ch) || ch === '.' || ch === ',' || CONFUSABLE[ch] !== undefined;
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
  let s = word;
  let negative = false;
  let code: string | null = null;
  if (s.length > 2 && s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1);
  }
  // Up to two leading marks: a sign and a currency, in either order.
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
  const suffix = suffixLength(s);
  if (suffix.length > 0) {
    code = suffix.code ?? code;
    s = s.slice(0, s.length - suffix.length);
    if (s.endsWith('-')) {
      negative = true;
      s = s.slice(0, -1);
    }
  }
  let run = 0;
  while (run < s.length && isNumberChar(s[run] ?? '')) run += 1;
  // The longest start of the run that reads as a number and leaves a valid suffix.
  for (let cut = run; cut >= 1; cut -= 1) {
    const rest = suffixOk(s.slice(cut));
    if (!rest.ok) continue;
    const read = readNumber(s.slice(0, cut), exponent, marks);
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
 * Finds the amount at the end of a row of words. Skips up to 3 trailing flag, sign, or currency
 * words (`12.50 A`, `12.50 -`, `12.50 EUR`). Joins a number split by a stray space (`12 .50`,
 * `12, 50`). Takes a currency or sign word before it (`$ 12.50`, `- 1.00`).
 */
export function trailingAmount(
  words: readonly string[],
  exponent: number,
  marks: readonly string[],
): TrailingAmount | null {
  let j = words.length - 1;
  let negative = false;
  let code: string | null = null;
  for (let skipped = 0; j >= 0 && skipped < 3; skipped += 1) {
    const w = words[j] ?? '';
    if (w === '-') negative = true;
    else if (isFlagWord(w) || isRateWord(w)) {
      // A flag letter after a price, or a VAT rate column after it (D4: `1.00 20%`).
    } else {
      const mark = currencyWord(w);
      if (mark === undefined) break;
      code = mark ?? code;
    }
    j -= 1;
  }
  if (j < 0) return null;
  const word = words[j] ?? '';
  let amount = parseAmountWord(word, exponent, marks);
  let start = j;
  if (amount === null && j >= 1) {
    const prev = words[j - 1] ?? '';
    // The left part must hold a real digit; its last character may be an OCR letter (`12B .50`).
    const lastLeft = prev[prev.length - 1] ?? '';
    const leftNumber = (isDigit(lastLeft) || CONFUSABLE[lastLeft] !== undefined) && hasDigit(prev);
    const joins =
      ((word.startsWith('.') || word.startsWith(',')) && leftNumber) ||
      ((prev.endsWith('.') || prev.endsWith(',')) && isDigit(word[0]) && hasDigit(prev));
    if (joins) {
      amount = parseAmountWord(prev + word, exponent, marks);
      start = j - 1;
    }
  }
  if (amount === null) return null;
  const before = words[start - 1];
  if (before !== undefined) {
    const mark = currencyWord(before);
    if (mark !== undefined) {
      code = mark ?? code;
      start -= 1;
    }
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
    const next = words[i + 1] ?? '';
    // Only the amount at the end of the row, or before one code letter.
    const rest = words.length - (i + 2);
    const last = rest === 0 || (rest === 1 && isFlagWord(words[i + 2] ?? ''));
    let join = false;
    if (SHORT_DECIMAL.test(w) && next.length === 1 && isDigit(next)) {
      const minor = Number((w + next).replace(/\D/g, ''));
      join = amounts.length === 0 ? last : amounts.includes(minor) || (last && minor === 0);
    }
    if (join) {
      out.push(w + next);
      i += 1;
    } else out.push(w);
  }
  return out;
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
  let s = word.toLowerCase();
  let unitGiven = false;
  let grams = false;
  for (const unit of units) {
    if (s.length > unit.length && s.endsWith(unit) && isDigit(s[s.length - unit.length - 1])) {
      s = s.slice(0, -unit.length);
      unitGiven = true;
      grams = unit === 'g';
      break;
    }
  }
  if (s.length === 0 || s.length > 12) return null;
  for (const ch of s) if (!isDigit(ch) && ch !== '.' && ch !== ',') return null;
  if (grams) {
    const read = parseDecimalMinor(s, 0);
    return read.ok && read.value > 0 ? { milli: read.value, unitGiven } : null;
  }
  const sep = Math.max(s.indexOf('.'), s.indexOf(','));
  if (sep < 0 && !unitGiven) return null;
  const read = parseDecimalMinor(s.replace(',', '.'), 3);
  return read.ok && read.value > 0 ? { milli: read.value, unitGiven } : null;
}
