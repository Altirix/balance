import { MAX_MINOR_AMOUNT, SCAN_MAX_ITEMS } from '@balance/schema';
import { currencyExponent, isCurrencyCode } from '../../money/currency';
import { ReceiptError } from '../errors';
import { matchKeyword, prepareLocale, type PreparedLocale } from './analyze';
import { parseAmountWord } from './amount';
import { cleanName } from './clean';
import type { ReceiptLayoutWords } from './locale';
import { localeTable } from './locale';
import type {
  ReceiptLayoutPage,
  LayoutLine,
  LayoutTotals,
  LayoutTaxGroup,
} from './layout-types';
import { buildRows, readSource, type Row } from './rows';
import type { OcrPage, ReceiptTextOptions } from './types';
import { digitCount, foldWords, letterCount, splitWords } from './words';

/*
 * Coded item layout reader (D33, 04 Algorithms section 3.10). Many shop receipts print each line
 * as a name row, then a row with the item number, the quantity, the unit price, the line amount,
 * and a tax code letter:
 *
 *   PITD MEDJOOL DATE
 *   539496   1x   8.99      8.99 Z
 *   IRC ORGANIC PITTED
 *   699135   1x   4.50      4.50-Z      <- a coupon: trailing minus, linked to the item above
 *
 * The same reader takes the one-row form ("Milk 1.10 Z"). It also reads the totals block: the
 * total, the total before tax, the tax amount, the tax table, the printed item count, and the
 * savings and coupon count. Card slip rows close the item list and nothing of them is kept.
 *
 * Pure: no I/O. Never throws on any text (only on an unknown currency, a bug of the caller).
 */

/** Letters and digits that OCR gives for a tax code letter, and the letter they stand for. */
const CODE_CONFUSABLE: Readonly<Record<string, string>> = { '7': 'Z', '2': 'Z' };

/** Most digits of an item number. A longer number is never kept (it may be a card number). */
const MAX_ITEM_NUMBER_DIGITS = 8;
/** Fewest characters of an item number. */
const MIN_ITEM_NUMBER_CHARS = 3;
/** A digit run this long in a name means the row is no item name (a card or phone number). */
const MAX_NAME_DIGIT_RUN = 8;
/** Fewest letters of a name on the same row as an item number. */
const MIN_SAME_ROW_NAME_LETTERS = 6;
/** Rows between a name row and its code row (a stray pen stroke row may sit between). */
const NAME_REACH = 2;

function isDigit(ch: string | undefined): boolean {
  return ch !== undefined && ch >= '0' && ch <= '9';
}

function isUpper(ch: string | undefined): boolean {
  return ch !== undefined && ch >= 'A' && ch <= 'Z';
}

/** Digits that OCR swaps with letters inside an item number. */
const NUMBER_CONFUSABLE: Readonly<Record<string, string>> = {
  O: '0',
  o: '0',
  D: '0',
  I: '1',
  l: '1',
  i: '1',
  '|': '1',
  S: '5',
  B: '8',
  Z: '2',
};

/** A folded phrase list, matched anywhere in the row or (with `^`) at the first word. */
interface Phrase {
  readonly words: readonly string[];
  readonly anchored: boolean;
}

interface PreparedLayout {
  readonly base: PreparedLocale;
  readonly paymentBlock: readonly Phrase[];
  readonly markers: readonly Phrase[];
  readonly itemCount: readonly Phrase[];
  readonly savings: readonly Phrase[];
  readonly coupons: readonly Phrase[];
  readonly taxTableHeader: ReadonlySet<string>;
  readonly taxWords: ReadonlySet<string>;
  readonly exclWords: ReadonlySet<string>;
}

function phrases(list: readonly string[]): Phrase[] {
  const out: Phrase[] = [];
  for (const p of list) {
    const anchored = p.startsWith('^');
    const words = foldWords(anchored ? p.slice(1) : p);
    if (words.length > 0) out.push({ words, anchored });
  }
  return out;
}

function foldSet(list: readonly string[]): Set<string> {
  return new Set(list.flatMap((w) => foldWords(w)));
}

const PREPARED = new WeakMap<ReceiptLayoutWords, PreparedLayout>();

export function prepareLayout(base: PreparedLocale): PreparedLayout {
  const words = base.table.layout;
  const cached = PREPARED.get(words);
  if (cached !== undefined) return cached;
  const prepared: PreparedLayout = {
    base,
    paymentBlock: phrases(words.paymentBlock),
    markers: phrases(words.markers),
    itemCount: phrases(words.itemCount),
    savings: phrases(words.savings),
    coupons: phrases(words.coupons),
    taxTableHeader: foldSet(words.taxTableHeader),
    taxWords: foldSet(words.taxWords),
    exclWords: foldSet(words.exclWords),
  };
  PREPARED.set(words, prepared);
  return prepared;
}

/** True when one of the phrases is in the folded words. */
function hasPhrase(folded: readonly string[], list: readonly Phrase[]): boolean {
  for (const p of list) {
    const last = p.anchored ? 0 : folded.length - p.words.length;
    for (let at = 0; at <= last; at += 1) {
      let all = true;
      for (let k = 0; k < p.words.length; k += 1) {
        if (folded[at + k] !== p.words[k]) {
          all = false;
          break;
        }
      }
      if (all) return true;
    }
  }
  return false;
}

/** An amount word with what may be glued to it: a sign and a code letter. */
interface PriceWord {
  /** Positive minor units. */
  readonly minor: number;
  readonly negative: boolean;
  readonly code: string | null;
}

/**
 * Reads one word as a price with an optional trailing minus and tax code: `8.99`, `8.99Z`,
 * `4.50-Z`, `4.50-`, and the OCR forms `4.50-7` and `5.99.7` (a Z read as 7). Null otherwise.
 */
export function readPriceWord(word: string, exponent: number, marks: readonly string[]): PriceWord | null {
  if (word.length === 0 || word.length > 24) return null;
  let s = word;
  let code: string | null = null;
  const last = s[s.length - 1];
  const before = s[s.length - 2];
  if (s.length >= 3 && isUpper(last) && (isDigit(before) || before === '-')) {
    code = last ?? null;
    s = s.slice(0, -1);
  }
  const plain = readSigned(s, exponent, marks);
  if (plain !== null) return { ...plain, code };
  // A code read as a digit and glued on: `4.50-7`, `5.99.7`, `6.897`.
  if (code === null && s.length >= 4) {
    const tail = s[s.length - 1] ?? '';
    const letter = CODE_CONFUSABLE[tail];
    if (letter !== undefined) {
      let t = s.slice(0, -1);
      if (t.endsWith('.') || t.endsWith(',')) t = t.slice(0, -1);
      const read = readSigned(t, exponent, marks);
      if (read !== null) return { ...read, code: letter };
    }
  }
  return null;
}

function readSigned(
  s: string,
  exponent: number,
  marks: readonly string[],
): { minor: number; negative: boolean } | null {
  let t = s;
  let negative = false;
  if (t.endsWith('-')) {
    negative = true;
    t = t.slice(0, -1);
  }
  if (t === '') return null;
  // Only digits, separators, a sign, and a currency mark: never a word with letters in it.
  if (letterCount(t.replace(/[OolISB]/g, '')) > 1) return null;
  const read = parseAmountWord(t, exponent, marks);
  if (read === null || read.minor === 0) {
    if (read !== null && read.minor === 0) return { minor: 0, negative };
    return null;
  }
  // Prices need the decimal places: `329540` is an item number, not an amount.
  if (exponent > 0 && !t.includes('.') && !t.includes(',')) return null;
  return { minor: Math.abs(read.minor), negative: negative || read.minor < 0 };
}

/** A single character that stands for a tax code letter after an amount. */
function codeWord(word: string): string | null {
  if (word.length !== 1) return null;
  if (isUpper(word)) return word;
  if (word >= 'a' && word <= 'z') return word.toUpperCase();
  return CODE_CONFUSABLE[word] ?? null;
}

/** True when the word holds no letter and no digit. */
function isPunctuation(word: string): boolean {
  return letterCount(word) === 0 && digitCount(word) === 0;
}

/** A quantity word: `1x`, `Ix`, `2X`, or a count followed by an `x` word. */
function quantityAt(words: readonly string[], at: number): { quantity: number; width: number } | null {
  const w = words[at] ?? '';
  const next = words[at + 1] ?? '';
  const count = (text: string): number | null => {
    if (text.length === 0 || text.length > 2) return null;
    let digits = '';
    for (const ch of text) {
      if (isDigit(ch)) digits += ch;
      else if (ch === 'I' || ch === 'l' || ch === '|' || ch === 'i' || ch === 'T') digits += '1';
      else return null;
    }
    const n = Number(digits);
    return n >= 1 && n <= 99 ? n : null;
  };
  // OCR reads the x of `1x` as `%` too.
  const isX = (text: string): boolean =>
    text === 'x' || text === 'X' || text === '×' || text === '%';
  if (w.length >= 2 && isX(w[w.length - 1] ?? '')) {
    const n = count(w.slice(0, -1));
    if (n !== null) return { quantity: n, width: 1 };
  }
  if (isX(next)) {
    const n = count(w);
    if (n !== null) return { quantity: n, width: 2 };
  }
  return null;
}

/** An item number word: mostly digits, 3 to 8 of them. Returns the digits. */
function itemNumberWord(word: string): string | null {
  if (word.length < MIN_ITEM_NUMBER_CHARS || word.length > MAX_ITEM_NUMBER_DIGITS + 1) return null;
  let digits = '';
  let real = 0;
  for (const ch of word) {
    if (isDigit(ch)) {
      digits += ch;
      real += 1;
    } else {
      const mapped = NUMBER_CONFUSABLE[ch];
      if (mapped === undefined) return null;
      digits += mapped;
    }
  }
  if (real * 4 < digits.length * 3 || digits.length > MAX_ITEM_NUMBER_DIGITS) return null;
  return digits;
}

/** The longest run of digits in the text. */
function longestDigitRun(text: string): number {
  let best = 0;
  let run = 0;
  for (const ch of text) {
    if (isDigit(ch)) {
      run += 1;
      if (run > best) best = run;
    } else if (ch !== ' ') run = 0;
  }
  return best;
}

/** A masked card number (`XXXXXXXX0990`, `**** 1234`): a run of masks, then digits. */
function masked(text: string): boolean {
  let n = 0;
  for (const ch of text) {
    if (ch === 'X' || ch === 'x' || ch === '*' || ch === '#') n += 1;
    else if (ch === ' ' && n > 0) continue;
    else {
      if (n >= 4 && isDigit(ch)) return true;
      n = 0;
    }
  }
  return false;
}

/** Name text of a name row: junk words at the edges dropped, cleaned. Empty when unsafe. */
function nameText(text: string): string {
  if (longestDigitRun(text) > MAX_NAME_DIGIT_RUN || digitCount(text) > MAX_NAME_DIGIT_RUN) return '';
  if (masked(text)) return '';
  const words = text.split(' ').filter((w) => w !== '');
  let from = 0;
  let to = words.length;
  while (from < to && isPunctuation(words[from] ?? '')) from += 1;
  while (to > from && isPunctuation(words[to - 1] ?? '')) to -= 1;
  return cleanName(words.slice(from, to).join(' '));
}

/** What one row says in the coded layout. */
type LayoutRow =
  | { readonly t: 'skip' }
  /** A card slip row: closes the item list. Nothing is kept. */
  | { readonly t: 'block' }
  | { readonly t: 'marker' }
  | { readonly t: 'name'; readonly name: string }
  | {
      readonly t: 'line';
      /** Name on the same row, or null when the name is on the row above. */
      readonly name: string | null;
      readonly itemNumber: string | null;
      readonly quantity: number;
      readonly unit: number | null;
      readonly line: number;
      readonly alt: number | null;
      readonly code: string | null;
      /** True for the item number form (number, quantity, prices, code). */
      readonly coded: boolean;
    }
  | { readonly t: 'taxhead' }
  /** A total or payment label whose amount is on the next row. */
  | { readonly t: 'kwhead'; readonly kw: 'total' | 'excl' | 'tax' | 'payment' }
  | { readonly t: 'taxrow'; readonly group: LayoutTaxGroup }
  | { readonly t: 'total'; readonly minor: number }
  | { readonly t: 'excl'; readonly minor: number }
  | { readonly t: 'tax'; readonly minor: number }
  | { readonly t: 'payment'; readonly minor: number }
  | { readonly t: 'count'; readonly count: number }
  | { readonly t: 'savings'; readonly minor: number; readonly coupons: number | null };

/** Reads a percent word ("20.00%", "0%") as basis points. */
function percentWord(word: string): number | null {
  const at = word.indexOf('%');
  if (at <= 0) return null;
  const num = word.slice(0, at).replace(',', '.');
  let whole = '';
  let frac = '';
  let dot = false;
  for (const ch of num) {
    if (isDigit(ch)) {
      if (dot) frac += ch;
      else whole += ch;
    } else if (ch === '.' && !dot) dot = true;
    else return null;
  }
  if (whole === '' || whole.length > 3 || frac.length > 3) return null;
  const bp = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  return bp <= 10_000 ? bp : null;
}

/** Tax on a net amount at a rate (basis points), the two usual roundings. */
function taxOn(net: number, bp: number): [number, number] {
  const exact = (net * bp) / 10_000;
  return [Math.floor(exact), Math.round(exact)];
}

function near(a: number, values: readonly number[], slack: number): boolean {
  return values.some((v) => Math.abs(v - a) <= slack);
}

/** A tax table row: a code, a rate, and the amounts after it. */
function taxRow(words: readonly string[], exponent: number, marks: readonly string[]): LayoutTaxGroup | null {
  let pct = -1;
  let rate: number | null = null;
  for (let i = 0; i < words.length; i += 1) {
    const r = percentWord(words[i] ?? '');
    if (r !== null) {
      pct = i;
      rate = r;
      break;
    }
  }
  // The rate is the second word (after the code), maybe after one junk word.
  if (pct < 1 || pct > 2 || rate === null) return null;
  const amounts: number[] = [];
  for (const w of words.slice(pct + 1)) {
    const p = readPriceWord(w, exponent, marks);
    if (p !== null && !p.negative) amounts.push(p.minor);
  }
  if (amounts.length === 0) return null;
  let code: string | null = null;
  for (let i = pct - 1; i >= 0 && i >= pct - 2; i -= 1) {
    const w = words[i] ?? '';
    const c = codeWord(w.length === 1 ? w : w.length === 2 && !isUpper(w[0]) ? (w[1] ?? '') : '');
    if (c !== null) {
      code = c;
      break;
    }
  }
  // "20% off 2.00" is no tax row, nor "1% 16.49 16.49 A" (an OCR "1x"): a tax row starts with
  // its code letter.
  if (code === null) return null;
  let net: number | null = null;
  let tax: number | null = null;
  let gross: number | null = null;
  const slack = 2;
  if (amounts.length >= 3) {
    const [a, b, c] = amounts.slice(-3) as [number, number, number];
    if (a + b === c) [net, tax, gross] = [a, b, c];
    else if (a + c === b) [net, tax, gross] = [a, c, b];
    else if (b + c === a) [gross, net, tax] = [a, b, c];
  }
  if (net === null && amounts.length >= 2) {
    const [a, b] = amounts.slice(-2) as [number, number];
    if (rate === 0) {
      if (b === 0) [net, tax, gross] = [a, 0, a];
    } else if (near(b, taxOn(a, rate), slack)) [net, tax, gross] = [a, b, a + b];
    else if (near(b, taxOn(a - b, rate), slack)) [gross, tax, net] = [a, b, a - b];
    else if (near(a, taxOn(b, rate), slack)) [tax, net, gross] = [a, b, a + b];
  }
  if (net === null && amounts.length === 1) {
    const a = amounts[0] as number;
    if (rate === 0) [net, tax, gross] = [a, 0, a];
    else {
      // One amount: the net when the row is short (the tax column was not read).
      net = a;
    }
  }
  return { code, rateBasisPoints: rate, netMinor: net, taxMinor: tax, grossMinor: gross };
}

/** The first integer word after the start (a count such as `= 45`). */
function countIn(words: readonly string[]): number | null {
  for (let i = words.length - 1; i >= 0; i -= 1) {
    const w = (words[i] ?? '').replace(/^[=:#]+|[=:.]+$/g, '');
    if (w.length >= 1 && w.length <= 4 && [...w].every((ch) => isDigit(ch))) {
      return Number(w);
    }
  }
  return null;
}

/** Reads one row. `inTable` is true after a tax table header. */
export function readLayoutRow(
  text: string,
  exponent: number,
  layout: PreparedLayout,
): LayoutRow {
  if (text.trim() === '') return { t: 'skip' };
  const marks = layout.base.table.decimalMarks;
  const words = splitWords(text);
  const folded = foldWords(text);
  if (hasPhrase(folded, layout.paymentBlock) || masked(text)) return { t: 'block' };

  // Count and savings rows first: their numbers are not item amounts.
  if (hasPhrase(folded, layout.itemCount)) {
    const n = countIn(words);
    return n === null ? { t: 'skip' } : { t: 'count', count: n };
  }
  if (hasPhrase(folded, layout.savings)) {
    let amount: number | null = null;
    let coupons: number | null = null;
    for (let i = 0; i < words.length; i += 1) {
      const w = words[i] ?? '';
      if (amount === null) {
        const p = readPriceWord(w, exponent, marks);
        if (p !== null) {
          amount = p.minor;
          continue;
        }
      }
      if (hasPhrase(foldWords(w), layout.coupons) && i > 0) {
        const c = countIn(words.slice(0, i));
        if (c !== null) coupons = c;
      }
    }
    return amount === null ? { t: 'skip' } : { t: 'savings', minor: amount, coupons };
  }
  const group = taxRow(words, exponent, marks);
  if (group !== null) return { t: 'taxrow', group };

  // The tail: junk, a code, the line amount (signed), maybe the unit price before it.
  let j = words.length - 1;
  for (let skipped = 0; j >= 0 && skipped < 3; skipped += 1) {
    const w = words[j] ?? '';
    if (isPunctuation(w) && w !== '-') {
      j -= 1;
      continue;
    }
    if (digitCount(w) === 0 && w.length >= 2 && letterCount(w) >= 2) {
      // Background text after the code (`EEE`), but not the code itself.
      const p = j > 0 ? readPriceWord(words[j - 1] ?? '', exponent, marks) : null;
      const q = j > 1 ? readPriceWord(words[j - 2] ?? '', exponent, marks) : null;
      if (p !== null || q !== null) {
        j -= 1;
        continue;
      }
    }
    break;
  }
  let code: string | null = null;
  let negative = false;
  let price: PriceWord | null = null;
  let start = j;
  const lastWord = words[j] ?? '';
  const asCode = codeWord(lastWord);
  if (asCode !== null && j >= 1) {
    let k = j - 1;
    if (words[k] === '-') {
      negative = true;
      k -= 1;
    }
    const p = readPriceWord(words[k] ?? '', exponent, marks);
    if (p !== null && p.code === null) {
      code = asCode;
      price = p;
      start = k;
    }
  }
  if (price === null) {
    const p = readPriceWord(lastWord, exponent, marks);
    if (p !== null) {
      price = p;
      code = p.code;
      start = j;
    } else if (lastWord.startsWith('-') && lastWord.length >= 2) {
      // `-Z` as its own word after the amount.
      const c = codeWord(lastWord.slice(1));
      const q = readPriceWord(words[j - 1] ?? '', exponent, marks);
      if (c !== null && q !== null) {
        price = q;
        code = c;
        negative = true;
        start = j - 1;
      }
    }
  }
  if (price === null) {
    // No amount: a heading, a marker, a name, or a keyword without its amount.
    const letters = letterCount(text);
    if (hasPhrase(folded, layout.markers) || starRun(text)) return { t: 'marker' };
    const header = folded.filter((w) => layout.taxTableHeader.has(w)).length;
    if (header >= 2 && folded.some((w) => layout.taxWords.has(w)) && words.length <= 8) {
      return { t: 'taxhead' };
    }
    if (letters < 3) return { t: 'skip' };
    const kw = matchKeyword(folded, layout.base);
    if (kw === 'payment') return { t: 'kwhead', kw };
    if (kw === 'total' || kw === 'subtotal' || kw === 'tax') {
      const excl = kw === 'subtotal' || folded.some((w) => layout.exclWords.has(w));
      return { t: 'kwhead', kw: excl ? 'excl' : kw === 'tax' ? 'tax' : 'total' };
    }
    const name = nameText(text);
    return name === '' ? { t: 'skip' } : { t: 'name', name };
  }
  if (words[start - 1] === '-') {
    negative = true;
    start -= 1;
  }
  const lineMinor = price.negative || negative ? -price.minor : price.minor;
  const label = words.slice(0, start);
  const labelText = label.join(' ');
  const labelFolded = foldWords(labelText);

  // Keyword rows: total, total before tax, tax, payment.
  const kw = labelFolded.length > 0 ? matchKeyword(labelFolded, layout.base) : null;
  if (kw !== null && letterCount(labelText) >= 2) {
    if (kw === 'payment') return { t: 'payment', minor: price.minor };
    if (kw === 'subtotal') return { t: 'excl', minor: price.minor };
    if (kw === 'total') {
      if (labelFolded.some((w) => layout.exclWords.has(w))) return { t: 'excl', minor: price.minor };
      return { t: 'total', minor: price.minor };
    }
    if (kw === 'tax') return { t: 'tax', minor: price.minor };
    if (kw === 'info' || kw === 'noise') return { t: 'skip' };
  }

  // The item number form: [item number] [quantity] [unit price] amount [code].
  let k = label.length - 1;
  let unit: number | null = null;
  const unitWord = readPriceWord(label[k] ?? '', exponent, marks);
  if (unitWord !== null && !unitWord.negative) {
    unit = unitWord.minor;
    k -= 1;
  }
  let quantity = 1;
  let quantitySeen = false;
  for (let back = 1; back <= 2 && k - back + 1 >= 0; back += 1) {
    const q = quantityAt(label, k - back + 1);
    if (q !== null && q.width === back) {
      quantity = q.quantity;
      quantitySeen = true;
      k -= back;
      break;
    }
  }
  let itemNumber: string | null = null;
  let numberAt = -1;
  for (let i = k; i >= 0 && i >= k - 1; i -= 1) {
    const n = itemNumberWord(label[i] ?? '');
    if (n !== null) {
      itemNumber = n;
      numberAt = i;
      break;
    }
  }
  const before = numberAt >= 0 ? label.slice(0, numberAt) : label.slice(0, k + 1);
  const nameLetters = letterCount(before.join(''));
  let alt: number | null = null;
  if (unit !== null && Math.abs(unit * quantity) <= MAX_MINOR_AMOUNT) {
    const product = unit * quantity;
    if (product !== Math.abs(lineMinor)) alt = lineMinor < 0 ? -product : product;
  }
  const coded = itemNumber !== null || quantitySeen || unit !== null;
  // Letters left of an item number are a name only when there are enough of them: short ones
  // are OCR noise from the table or a finger at the edge of the photo.
  if (coded && nameLetters < MIN_SAME_ROW_NAME_LETTERS) {
    return { t: 'line', name: null, itemNumber, quantity, unit, line: lineMinor, alt, code, coded: true };
  }
  if (!coded && nameLetters < 2) {
    // Only an amount: a line whose name is on the row above.
    return { t: 'line', name: null, itemNumber: null, quantity: 1, unit: null, line: lineMinor, alt: null, code, coded: false };
  }
  // One row: the name and its amount.
  const name = nameText(before.join(' '));
  if (name === '') return { t: 'skip' };
  return {
    t: 'line',
    name,
    itemNumber,
    quantity,
    unit: alt === null ? unit : null,
    line: lineMinor,
    alt,
    code,
    coded,
  };
}

/** A row of stars or other decoration (`**** START OF ... ****`). */
function starRun(text: string): boolean {
  let n = 0;
  let best = 0;
  for (const ch of text) {
    if (ch === '*' || ch === '#' || ch === '=') {
      n += 1;
      if (n > best) best = n;
    } else if (ch !== ' ') n = 0;
  }
  return best >= 3;
}

const EMPTY_TOTALS: LayoutTotals = {
  totalMinor: null,
  totalExclMinor: null,
  taxMinor: null,
  paymentMinor: null,
  itemsSold: null,
  savingsMinor: null,
  couponCount: null,
  taxGroups: [],
};

/**
 * Reads one photo of a receipt in the coded item layout. Returns the item and coupon lines (a
 * coupon is linked to the item above it), the totals block, and how many rows fit the layout.
 * Throws ReceiptError `RECEIPT_CURRENCY_UNKNOWN` only for an unknown currency.
 */
export function readReceiptLayout(
  input: OcrPage | string,
  options: ReceiptTextOptions,
  page = 0,
): ReceiptLayoutPage {
  if (!isCurrencyCode(options.currency)) {
    throw new ReceiptError('RECEIPT_CURRENCY_UNKNOWN', `unknown currency ${options.currency}`);
  }
  const exponent = currencyExponent(options.currency);
  const layout = prepareLayout(prepareLocale(localeTable(options.locale)));
  const rows: Row[] = buildRows(readSource(input).lines);
  const lines: LayoutLine[] = [];
  let totals: {
    -readonly [K in keyof LayoutTotals]: LayoutTotals[K];
  } = { ...EMPTY_TOTALS, taxGroups: [] };
  const groups: LayoutTaxGroup[] = [];
  let closed = false;
  let hasEnd = false;
  let codedRows = 0;
  /** The last name row not yet used, and its row index. */
  let pendingName: { name: string; row: number; lines: readonly number[]; confidence: number | null } | null =
    null;
  let lastItem = -1;
  let pendingKw: { kw: 'total' | 'excl' | 'tax' | 'payment'; row: number } | null = null;

  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r] as Row;
    let read = readLayoutRow(row.text, exponent, layout);
    if (
      pendingKw !== null &&
      pendingKw.row === r - 1 &&
      read.t === 'line' &&
      read.name === null &&
      !read.coded &&
      read.line > 0
    ) {
      // R5: a total or payment label, and its amount on the next row.
      read = { t: pendingKw.kw, minor: read.line };
    }
    pendingKw = null;
    switch (read.t) {
      case 'kwhead':
        pendingKw = { kw: read.kw, row: r };
        if (read.kw === 'payment') closed = closed || lines.length > 0;
        pendingName = null;
        break;
      case 'skip':
        break;
      case 'block':
        closed = lines.length > 0 || closed;
        hasEnd = hasEnd || lines.length > 0;
        pendingName = null;
        break;
      case 'marker':
        pendingName = null;
        break;
      case 'name':
        if (!closed) pendingName = { name: read.name, row: r, lines: row.lines, confidence: row.confidence };
        break;
      case 'taxhead':
        hasEnd = true;
        closed = closed || lines.length > 0;
        break;
      case 'taxrow':
        hasEnd = true;
        closed = closed || lines.length > 0;
        groups.push(read.group);
        break;
      case 'total':
        hasEnd = true;
        closed = true;
        // The largest total, the last of equals: a card slip may repeat it.
        if (totals.totalMinor === null || read.minor >= totals.totalMinor) totals.totalMinor = read.minor;
        break;
      case 'excl':
        hasEnd = true;
        closed = closed || lines.length > 0;
        totals.totalExclMinor = read.minor;
        break;
      case 'tax':
        if (lines.length > 0 || closed) {
          hasEnd = true;
          closed = true;
          totals.taxMinor = read.minor;
        }
        break;
      case 'payment':
        hasEnd = true;
        closed = true;
        if (read.minor > 0) totals.paymentMinor = read.minor;
        break;
      case 'count':
        hasEnd = true;
        closed = true;
        totals.itemsSold = read.count;
        break;
      case 'savings':
        hasEnd = true;
        closed = true;
        totals.savingsMinor = read.minor;
        if (read.coupons !== null) totals.couponCount = read.coupons;
        break;
      case 'line': {
        if (closed || lines.length >= SCAN_MAX_ITEMS * 2) break;
        if (read.coded) codedRows += 1;
        let name = read.name ?? '';
        const sourceLines = [...row.lines];
        let confidence = row.confidence;
        if (read.name === null && pendingName !== null && r - pendingName.row <= NAME_REACH) {
          name = pendingName.name;
          sourceLines.unshift(...pendingName.lines);
          confidence =
            confidence === null
              ? pendingName.confidence
              : pendingName.confidence === null
                ? confidence
                : Math.min(confidence, pendingName.confidence);
        }
        pendingName = null;
        const negative = read.line < 0;
        lines.push({
          name,
          itemNumber: read.itemNumber,
          quantity: read.quantity,
          unitMinor: read.unit,
          lineMinor: read.line,
          altLineMinor: read.alt,
          taxCode: read.code,
          discountOf: negative && lastItem >= 0 ? lastItem : null,
          confidence,
          sourceLines,
          page,
          doubtful: false,
        });
        if (!negative) lastItem = lines.length - 1;
        break;
      }
    }
  }
  totals = { ...totals, taxGroups: groups };
  return { lines, totals, hasEnd, codedRows };
}
