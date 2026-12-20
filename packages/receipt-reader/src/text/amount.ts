import { at, isCurrencyCode, parseDecimalMinor } from '@balance/core';
import { SCAN_MAX_AMOUNT_TEXT_LENGTH, SCAN_MAX_QUANTITY } from '@balance/schema';
import { isDigit, isUpper } from './words';

/*
 * Amounts in OCR text (04 Algorithms 3.10, R1 and R1a). Each function reads a word or a few words
 * of at most `SCAN_MAX_AMOUNT_TEXT_LENGTH` characters with plain loops, so a row is linear (R10).
 */

export interface TextAmount {
  readonly minor: number;
  readonly corrected: boolean;
  readonly code: string | null;
}

const SYMBOLS = new Set('$£€¥￥円₹₩₽₺₪₫฿₱₦₴₸₡₲₵₭₮₼₾');
const SYMBOL_CODES: Readonly<Record<string, string>> = {
  '£': 'GBP',
  '€': 'EUR',
  円: 'JPY',
  '₹': 'INR',
};
/** R1a: letters OCR reads for a digit inside a number. */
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

const isLetter = (ch: string | undefined): boolean => ch !== undefined && /[a-zA-Z]/.test(ch);
const isCodeWord = (word: string): boolean => /^[A-Z]{3}$/.test(word) && isCurrencyCode(word);
const isFlagWord = (word: string): boolean =>
  word.length === 1 ? isUpper(word) || word === '*' || word === '#' : word === '**';

/** A currency word: its code, null for a symbol of no single code, undefined for no currency. */
function currencyWord(word: string): string | null | undefined {
  if (SYMBOLS.has(word)) return SYMBOL_CODES[word] ?? null;
  if (isCodeWord(word)) return word;
  return /^[A-Z]{1,3}\$$/.test(word) ? null : undefined;
}

/** A rate word such as `20%` or `5.5%`: a VAT column printed after the line amount. */
export const isRateWord = (word: string): boolean =>
  word.length <= 6 && /^[\d.,]*\d[\d.,]*%$/.test(word);

function prefixLength(s: string): { length: number; code: string | null } {
  const first = s[0] ?? '';
  if (SYMBOLS.has(first)) return { length: 1, code: SYMBOL_CODES[first] ?? null };
  const dollar = /^[A-Z]{1,3}\$/.exec(s); // `US$`, `A$`, `NZ$`
  if (dollar !== null) return { length: dollar[0].length, code: null };
  if (s.length > 3 && isCodeWord(s.slice(0, 3)) && !isLetter(s[3])) {
    return { length: 3, code: s.slice(0, 3) };
  }
  return { length: 0, code: null };
}

function suffixLength(s: string): { length: number; code: string | null } {
  const last = s[s.length - 1] ?? '';
  if (SYMBOLS.has(last)) return { length: 1, code: SYMBOL_CODES[last] ?? null };
  if (s.length > 3 && isCodeWord(s.slice(-3)) && !isLetter(s[s.length - 4])) {
    return { length: 3, code: s.slice(-3) };
  }
  return { length: 0, code: null };
}

/** What may follow the number: a trailing minus, a code letter, a flag (`-`, `-Z`, `A`, `**`). */
function suffixOk(rest: string): { ok: boolean; negative: boolean } {
  const negative = rest.endsWith('-') || (rest.length === 2 && rest[0] === '-');
  const s = rest.endsWith('-') ? rest.slice(0, -1) : negative ? rest.slice(1) : rest;
  return { ok: /^(\*\*|[a-zA-Z*#]?)$/.test(s), negative };
}

interface NumberParts {
  readonly digits: string;
  readonly real: number;
  readonly confused: number;
  readonly seps: readonly { at: number; ch: string }[];
}

function numberParts(num: string): NumberParts | null {
  let digits = '';
  let real = 0;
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
  }
  return { digits, real, confused: digits.length - real, seps };
}

/**
 * The decimal mark: the last mark, followed by exactly as many digits as the currency has
 * decimals. Null: no valid reading. Undefined: a zero-decimal amount with no decimal mark.
 */
function decimalMark(
  parts: NumberParts,
  exponent: number,
  marks: readonly string[],
): { at: number; ch: string } | undefined | null {
  const last = parts.seps[parts.seps.length - 1];
  const after = last === undefined ? -1 : parts.digits.length - last.at;
  if (exponent > 0) {
    return last === undefined || after !== exponent || !marks.includes(last.ch) ? null : last;
  }
  if (last === undefined || after !== 2 || !marks.includes(last.ch)) return undefined;
  return parts.digits.slice(last.at) === '00' ? last : null;
}

/** Other marks must group 3 digits. */
function groupsOk(
  grouping: readonly { at: number; ch: string }[],
  decimal: { at: number; ch: string } | undefined,
  intEnd: number,
): boolean {
  let prevAt = 0;
  for (let g = 0; g < grouping.length; g += 1) {
    const sep = at(grouping, g);
    if (sep.ch === decimal?.ch || grouping[0]?.ch !== sep.ch) return false;
    const size = sep.at - prevAt;
    if (g === 0 ? size < 1 || size > 3 : size !== 3) return false;
    prevAt = sep.at;
  }
  return grouping.length === 0 || intEnd - prevAt === 3;
}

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
  const read = parseDecimalMinor(
    fraction === '' || exponent === 0 ? whole : `${whole}.${fraction}`,
    exponent,
  );
  return read.ok ? { minor: read.value, corrected: parts.confused > 0 } : null;
}

const isNumberChar = (ch: string): boolean =>
  isDigit(ch) || ch === '.' || ch === ',' || CONFUSABLE[ch] !== undefined;

interface Marked {
  readonly s: string;
  readonly negative: boolean;
  readonly code: string | null;
}

/** Signs and currency marks around the number: `(3.00)`, `-$1.00`, `12,50EUR`, `1.00-`. */
function stripMarks(word: string): Marked {
  const parens = word.length > 2 && word.startsWith('(') && word.endsWith(')');
  let s = parens ? word.slice(1, -1) : word;
  let negative = parens;
  let code: string | null = null;
  for (let round = 0; round < 2; round += 1) {
    if (s.startsWith('-')) negative = true;
    if (s.startsWith('-') || s.startsWith('+')) s = s.slice(1);
    const prefix = prefixLength(s);
    if (prefix.length > 0) {
      code = prefix.code ?? code;
      s = s.slice(prefix.length);
    } else if ((s[0] === 'S' || s[0] === 's') && isDigit(s[1]) && round === 0) {
      s = s.slice(1); // R1a: OCR reads `$` as `S`.
    }
  }
  const suffix = suffixLength(s);
  if (suffix.length === 0) return { s, negative, code };
  s = s.slice(0, s.length - suffix.length);
  code = suffix.code ?? code;
  return s.endsWith('-') ? { s: s.slice(0, -1), negative: true, code } : { s, negative, code };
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
    const minus = (negative || rest.negative) && read.minor !== 0;
    return { minor: minus ? -read.minor : read.minor, corrected: read.corrected, code };
  }
  return null;
}

/** A number split by a stray space (`12 .50`, `12, 50`, `12B .50`): the left part has a digit. */
function splitNumber(prev: string, word: string): boolean {
  const lastLeft = prev[prev.length - 1] ?? '';
  const leftNumber = (isDigit(lastLeft) || CONFUSABLE[lastLeft] !== undefined) && /\d/.test(prev);
  return (
    (/^[.,]/.test(word) && leftNumber) ||
    (/[.,]$/.test(prev) && isDigit(word[0]) && /\d/.test(prev))
  );
}

/** R1: the amount at the end of a row and the index of its first word. */
export function trailingAmount(
  words: readonly string[],
  exponent: number,
  marks: readonly string[],
): { amount: TextAmount; start: number } | null {
  let j = words.length - 1;
  let negative = false;
  let code: string | null = null;
  for (let skipped = 0; j >= 0 && skipped < 3; skipped += 1, j -= 1) {
    const w = words[j] ?? '';
    if (w === '-') negative = true;
    else if (!isFlagWord(w) && !isRateWord(w)) {
      const mark = currencyWord(w);
      if (mark === undefined) break;
      code = mark ?? code;
    }
  }
  if (j < 0) return null;
  const word = words[j] ?? '';
  const prev = words[j - 1] ?? '';
  let start = j;
  let amount = parseAmountWord(word, exponent, marks);
  if (amount === null && j >= 1 && splitNumber(prev, word)) {
    amount = parseAmountWord(prev + word, exponent, marks);
    start = j - 1;
  }
  if (amount === null) return null;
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

const SHORT_DECIMAL = /^-?\d{1,5}[.,]\d$/;

function twoDecimalMinor(word: string): number | null {
  const w = word.replace(/[A-Z*#]$/, '');
  return /^-?\d[\d.,]*[.,]\d\d$/.test(w) ? Number(w.replace(/\D/g, '')) : null;
}

/**
 * D10: a last digit split off an amount joined again (`1.5 8` to `1.58`), for two decimal places.
 */
export function joinSplitDecimals(words: readonly string[], exponent: number): string[] {
  if (exponent !== 2) return [...words];
  const amounts = words.map(twoDecimalMinor).filter((m): m is number => m !== null);
  const out: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i] ?? '';
    const next = words[i + 1] ?? '';
    const rest = words.length - (i + 2);
    const last = rest === 0 || (rest === 1 && isFlagWord(words[i + 2] ?? ''));
    const minor = Number((w + next).replace(/\D/g, ''));
    const joins =
      SHORT_DECIMAL.test(w) &&
      next.length === 1 &&
      isDigit(next) &&
      (amounts.length === 0 ? last : amounts.includes(minor) || (last && minor === 0));
    out.push(joins ? w + next : w);
    if (joins) i += 1;
  }
  return out;
}

/** A whole quantity from 1 to `SCAN_MAX_QUANTITY` written as 1 or 2 digits, or null. */
export function quantityWord(word: string): number | null {
  const n = /^\d\d?$/.test(word) ? Number(word) : 0;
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
  if (!/^[\d.,]{1,12}$/.test(s)) return null;
  if (unit !== 'g' && !/[.,]/.test(s) && !unitGiven) return null;
  const read = unit === 'g' ? parseDecimalMinor(s, 0) : parseDecimalMinor(s.replace(',', '.'), 3);
  return read.ok && read.value > 0 ? { milli: read.value, unitGiven } : null;
}
