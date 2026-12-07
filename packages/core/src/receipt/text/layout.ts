import { MAX_MINOR_AMOUNT, SCAN_MAX_ITEMS } from '@balance/schema';
import { currencyExponent, isCurrencyCode } from '../../money/currency';
import { ReceiptError } from '../errors';
import { matchKeyword, prepareLocale, wordMatches, type PreparedLocale } from './analyze';
import { isRateWord, joinSplitDecimals, parseAmountWord } from './amount';
import { cleanName } from './clean';
import type { ReceiptLayoutWords } from './locale';
import { localeTable } from './locale';
import type { ReceiptLayoutPage, LayoutLine, LayoutTotals, LayoutTaxGroup } from './layout-types';
import { buildRows, readSource, type Row } from './rows';
import { normaliseBox, unionBox, type LinePlace, type NormBox } from './position';
import type { OcrBox, OcrPage, ReceiptTextOptions } from './types';
import { digitCount, foldWords, isDigit, isUpper, letterCount, splitWords } from './words';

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
/** The item number is one of the first words of a row (after noise at the paper edge). */
const ITEM_NUMBER_REACH = 3;
/** Words from the end of a label where the unit price may be. */
const UNIT_REACH = 4;
/** Words at the end of a row that may follow the line amount (code, sign, junk). */
const TAIL_WORDS = 5;
/** Fewest letters of a name on the same row as an item number. */
const MIN_SAME_ROW_NAME_LETTERS = 6;
/** Rows between a name row and its code row (a stray pen stroke row may sit between). */
const NAME_REACH = 2;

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

/** Words that OCR glues to the next keyword when it misses the space or reads `(` as a letter. */
const GLUE_HEADS = ['total', 'subtotal'];

/**
 * Splits a folded word that is a keyword glued to another (`totalcexcl` from `TOTAL(EXCL`): a
 * head word, at most one stray character, then a word of the "before tax" list or `incl`.
 */
function unglue(folded: readonly string[], layout: PreparedLayout): string[] {
  const out: string[] = [];
  for (const w of folded) {
    let split = false;
    for (const head of GLUE_HEADS) {
      if (!w.startsWith(head) || w.length <= head.length + 2) continue;
      for (let skip = 0; skip <= 1 && !split; skip += 1) {
        const rest = w.slice(head.length + skip);
        if (layout.exclWords.has(rest) || rest === 'incl' || rest === 'inc') {
          out.push(head, rest);
          split = true;
        }
      }
      if (split) break;
    }
    if (!split) out.push(w);
  }
  return out;
}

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

/** True when one of the phrases is in the folded words (one wrong letter in a long word). */
function hasPhrase(folded: readonly string[], list: readonly Phrase[]): boolean {
  for (const p of list) {
    const last = p.anchored ? 0 : folded.length - p.words.length;
    for (let at = 0; at <= last; at += 1) {
      let all = true;
      for (let k = 0; k < p.words.length; k += 1) {
        if (!wordMatches(p.words[k] ?? '', folded[at + k] ?? '')) {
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
export function readPriceWord(
  word: string,
  exponent: number,
  marks: readonly string[],
): PriceWord | null {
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
  // A code read as a digit and glued on: `4.50-7`, `5.99.7`, `6.897`, `6.941`. The amount has
  // exactly `exponent` decimals, so one more digit after them is no part of it.
  if (code === null && s.length >= 4) {
    const tail = s[s.length - 1] ?? '';
    const letter = CODE_CONFUSABLE[tail] ?? (isDigit(tail) && exponent > 0 ? tail : undefined);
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
  // `fA`, `LZ`: a speck of noise glued before the letter.
  if (word.length === 2 && isUpper(word[1]) && !isDigit(word[0])) return word[1] ?? null;
  if (word.length !== 1) return null;
  if (isUpper(word)) return word;
  if (word >= 'a' && word <= 'z') return word.toUpperCase();
  // A digit stays as read: the checks map it to a code of the tax table that looks like it.
  return CODE_CONFUSABLE[word] ?? (isDigit(word) ? word : null);
}

/** True when the word holds no letter and no digit. */
function isPunctuation(word: string): boolean {
  return letterCount(word) === 0 && digitCount(word) === 0;
}

/** A quantity word: `1x`, `Ix`, `2X`, or a count followed by an `x` word. */
function quantityAt(
  words: readonly string[],
  at: number,
): { quantity: number; width: number } | null {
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
  if (longestDigitRun(text) > MAX_NAME_DIGIT_RUN || digitCount(text) > MAX_NAME_DIGIT_RUN)
    return '';
  if (masked(text)) return '';
  const words = text.split(' ').filter((w) => w !== '');
  let upper = 0;
  let lower = 0;
  for (const ch of text) {
    if (isUpper(ch)) upper += 1;
    else if (ch >= 'a' && ch <= 'z') lower += 1;
  }
  // In an upper case name, a word with lower case letters at an edge is OCR noise from the table
  // or a hand around the paper ("Ee CHICKEN THIGHS Foo").
  const capitals = upper >= 3 * lower && upper >= 3;
  const junk = (w: string): boolean =>
    isPunctuation(w) || (capitals && [...w].some((ch) => ch >= 'a' && ch <= 'z'));
  let from = 0;
  let to = words.length;
  while (from < to && junk(words[from] ?? '')) from += 1;
  while (to > from && junk(words[to - 1] ?? '')) to -= 1;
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
  /**
   * `split`: the amount with a short number right before it joined in front (`45 4.75` as
   * 454.75), when the reader may have set a gap inside the number. Kept only when the totals
   * confirm it.
   */
  | { readonly t: 'total'; readonly minor: number; readonly split: number | null }
  | { readonly t: 'excl'; readonly minor: number }
  | { readonly t: 'tax'; readonly minor: number }
  | { readonly t: 'payment'; readonly minor: number; readonly split: number | null }
  | { readonly t: 'count'; readonly count: number | null }
  | { readonly t: 'savings'; readonly minor: number; readonly coupons: number | null };

/** Reads a percent word ("20.00%", "0%") as basis points. */
function percentWord(word: string): number | null {
  const at = word.indexOf('%');
  if (at <= 0) return null;
  // The reader may print a zero as the letter O (`O%`, `2O%`).
  const num = word.slice(0, at).replace(',', '.').replace(/[Oo]/g, '0');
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

/** True when every character is a digit or a decimal mark. */
function numberish(word: string): boolean {
  if (word === '') return false;
  for (const ch of word) if (!isDigit(ch) && ch !== '.' && ch !== ',') return false;
  return true;
}

/** A rate printed with a space before its sign (`0 %`, `20 %`) as one word (`0%`, `20%`). */
function joinPercent(words: readonly string[]): string[] {
  const out: string[] = [];
  for (const w of words) {
    const last = out[out.length - 1];
    if (w === '%' && last !== undefined && numberish(last)) out[out.length - 1] = `${last}%`;
    else out.push(w);
  }
  return out;
}

/** Weight units of a weight row (`0.438 kg @ £15.99/kg`). */
const WEIGHT_UNITS = ['kg', 'lb', 'g'];

/**
 * A weight row with no line amount of its own: a weight and a price per weight unit, under the
 * item it belongs to (`0.438 kg @ £15.99/kg`). Its numbers are no line.
 */
function weightRow(words: readonly string[]): boolean {
  let weight = false;
  let at = false;
  for (let i = 0; i < words.length; i += 1) {
    const w = (words[i] ?? '').toLowerCase();
    if (w === '@') at = true;
    for (const unit of WEIGHT_UNITS) {
      if (w.endsWith(`/${unit}`)) at = true;
      const glued =
        w.length > unit.length && w.endsWith(unit) && numberish(w.slice(0, -unit.length));
      if (glued || (w === unit && numberish(words[i - 1] ?? ''))) weight = true;
    }
  }
  return weight && at;
}

/** Minor units a printed tax may be off from the rate times the net and still fit. */
const TAX_ROW_SLACK = 2;

/** Tax on a net amount at a rate (basis points), the two usual roundings. */
function taxOn(net: number, bp: number): [number, number] {
  const exact = (net * bp) / 10_000;
  return [Math.floor(exact), Math.round(exact)];
}

function near(a: number, values: readonly number[], slack: number): boolean {
  return values.some((v) => Math.abs(v - a) <= slack);
}

/** A tax table row: a code, a rate, and the amounts after it. */
function taxRow(
  printed: readonly string[],
  exponent: number,
  marks: readonly string[],
): LayoutTaxGroup | null {
  const words = joinPercent(printed);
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
    const c = w.length === 1 ? codeWord(w) : null;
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
    } else if (near(b, taxOn(a, rate), TAX_ROW_SLACK)) [net, tax, gross] = [a, b, a + b];
    else if (near(b, taxOn(a - b, rate), TAX_ROW_SLACK)) [gross, tax, net] = [a, b, a - b];
    else if (near(a, taxOn(b, rate), TAX_ROW_SLACK)) [tax, net, gross] = [a, b, a + b];
  }
  if (net === null && amounts.length === 1) {
    const a = amounts[0] as number;
    if (rate === 0) [net, tax, gross] = [a, 0, a];
    else {
      // One amount: the net when the row is short (the tax column was not read).
      net = a;
    }
  }
  if (net === null) return null;
  return { code, rateBasisPoints: rate, netMinor: net, taxMinor: tax, grossMinor: gross };
}

/** The last whole number word of the row, of 1 to 4 digits (a count such as `= 45`). */
function countIn(words: readonly string[]): number | null {
  for (let i = words.length - 1; i >= 0; i -= 1) {
    const w = (words[i] ?? '').replace(/^[=:#]+|[=:.]+$/g, '');
    if (w.length >= 1 && w.length <= 4 && [...w].every((ch) => isDigit(ch))) {
      return Number(w);
    }
  }
  return null;
}

/** Reads one row on its own. The caller tells a tax table row from the rows around it. */
export function readLayoutRow(text: string, exponent: number, layout: PreparedLayout): LayoutRow {
  if (text.trim() === '') return { t: 'skip' };
  const marks = layout.base.table.decimalMarks;
  const words = joinSplitDecimals(splitWords(text), exponent);
  const folded = foldWords(text);
  if (hasPhrase(folded, layout.paymentBlock) || masked(text)) return { t: 'block' };
  // A weight row under its item: the weight and the price per kilogram are no line (D7).
  if (weightRow(words) && readPriceWord(words[words.length - 1] ?? '', exponent, marks) === null) {
    return { t: 'skip' };
  }

  // Count and savings rows first: their numbers are not item amounts.
  if (hasPhrase(folded, layout.itemCount)) {
    // An unread number still marks the row, so the totals block reaches past it.
    return { t: 'count', count: countIn(words) };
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

  // The tail: the line amount (signed), then maybe a code, then maybe junk from the table
  // around the paper (`8.99 7 EEE`). The amount is the rightmost price word among the last
  // words, with only a code, signs, and words without digits after it.
  let code: string | null = null;
  let negative = false;
  let price: PriceWord | null = null;
  let start = words.length;
  for (let k = words.length - 1; k >= 0 && k >= words.length - TAIL_WORDS; k -= 1) {
    const w = words[k] ?? '';
    const p = readPriceWord(w, exponent, marks);
    if (p !== null) {
      price = p;
      code = p.code;
      start = k;
      break;
    }
    const tailish = w.length === 1 || digitCount(w) === 0 || (w.length === 2 && w[0] === '-');
    if (!tailish) break;
  }
  if (price !== null && code === null) {
    let k = start + 1;
    if (words[k] === '-') {
      negative = true;
      k += 1;
    }
    const w = words[k] ?? '';
    if (w.length === 2 && w[0] === '-') {
      const c = codeWord(w.slice(1));
      if (c !== null) {
        negative = true;
        code = c;
      }
    } else code = codeWord(w);
  }
  if (price === null) {
    // No amount: a heading, a marker, a name, or a keyword without its amount.
    const letters = letterCount(text);
    if (hasPhrase(folded, layout.markers) || starRun(text)) return { t: 'marker' };
    const header = folded.filter((w) => layout.taxTableHeader.has(w)).length;
    if (header >= 2 && folded.some((w) => layout.taxWords.has(w)) && words.length <= 8) {
      return { t: 'taxhead' };
    }
    // An item number, a quantity, and a unit price, but the line amount is unreadable (`6AT`,
    // `£487`): the line is the quantity times the unit price. A coupon prints a positive unit
    // price, so the negative is the second reading.
    const form = codedLabel(words, exponent, marks);
    if (form.quantitySeen && form.unit !== null) {
      const product = form.unit * form.quantity;
      if (product > 0 && product <= MAX_MINOR_AMOUNT) {
        return {
          t: 'line',
          name: null,
          itemNumber: form.itemNumber,
          quantity: form.quantity,
          unit: form.unit,
          line: product,
          alt: -product,
          code: null,
          coded: true,
        };
      }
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
  // D4: a VAT rate column right before the line amount is no count (`3 £1.20 20% £3.60`).
  const end = start > 0 && isRateWord(words[start - 1] ?? '') ? start - 1 : start;
  const label = words.slice(0, end);
  const labelText = label.join(' ');
  const labelFolded = unglue(foldWords(labelText), layout);

  // Keyword rows: total, total before tax, tax, payment.
  const kw = labelFolded.length > 0 ? matchKeyword(labelFolded, layout.base) : null;
  if (kw !== null && letterCount(labelText) >= 2) {
    const split = splitTotal(words, start, exponent, marks);
    if (kw === 'payment') return { t: 'payment', minor: price.minor, split };
    if (kw === 'subtotal') return { t: 'excl', minor: price.minor };
    if (kw === 'total') {
      if (labelFolded.some((w) => layout.exclWords.has(w)))
        return { t: 'excl', minor: price.minor };
      return { t: 'total', minor: price.minor, split };
    }
    if (kw === 'tax') return { t: 'tax', minor: price.minor };
    if (kw === 'info' || kw === 'noise') return { t: 'skip' };
  }

  // The item number form: [item number] [quantity] [unit price] amount [code].
  const form = codedLabel(label, exponent, marks, lineMinor);
  const { itemNumber, unit } = form;
  // A discount row prints a percent, never a count (`DISCOUNT 50% -2.90`).
  const quantity = lineMinor < 0 ? 1 : form.quantity;
  const nameLetters = letterCount(form.before.join(''));
  let alt: number | null = null;
  if (unit !== null && Math.abs(unit * quantity) <= MAX_MINOR_AMOUNT) {
    const product = unit * quantity;
    if (product !== Math.abs(lineMinor)) alt = lineMinor < 0 ? -product : product;
  }
  const coded = itemNumber !== null || form.quantitySeen || unit !== null;
  // Letters left of an item number are a name only when there are enough of them: short ones
  // are OCR noise from the table or a finger at the edge of the photo.
  if (coded && nameLetters < MIN_SAME_ROW_NAME_LETTERS) {
    return {
      t: 'line',
      name: null,
      itemNumber,
      quantity,
      unit,
      line: lineMinor,
      alt,
      code,
      coded: true,
    };
  }
  if (!coded && nameLetters < 2) {
    // Only an amount: a line whose name is on the row above.
    return {
      t: 'line',
      name: null,
      itemNumber: null,
      quantity: 1,
      unit: null,
      line: lineMinor,
      alt: null,
      code,
      coded: false,
    };
  }
  const before = form.before;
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

/**
 * D11: the amount at `start` with the short whole number right before it joined in front (`45 4.75`
 * as 454.75), or null. The reader can set a gap inside the number of a screenshot.
 */
function splitTotal(
  words: readonly string[],
  start: number,
  exponent: number,
  marks: readonly string[],
): number | null {
  const head = words[start - 1] ?? '';
  const tail = words[start] ?? '';
  if (!/^\d{1,3}$/.test(head) || !isDigit(tail[0])) return null;
  const joined = readPriceWord(head + tail, exponent, marks);
  return joined === null || joined.negative ? null : joined.minor;
}

/** The parts of the label of a coded row. */
interface CodedLabel {
  readonly itemNumber: string | null;
  readonly quantity: number;
  readonly quantitySeen: boolean;
  readonly unit: number | null;
  /** Words before the item number (or before the quantity): a name, or noise. */
  readonly before: readonly string[];
}

/** Punctuation that OCR puts at the edges of a word (`1x]`, `|1x`). */
function trimWord(word: string): string {
  let a = 0;
  let b = word.length;
  while (a < b && '[]|(){}\\/:;,.\'"`~'.includes(word[a] ?? '')) a += 1;
  while (b > a && '[]|(){}\\/:;,\'"`~'.includes(word[b - 1] ?? '')) b -= 1;
  return word.slice(a, b);
}

/**
 * Reads `[item number] [quantity] [unit price]` in the label of a row, with OCR noise between
 * the parts. The item number is one of the first words; the unit price is the last price word.
 */
function codedLabel(
  label: readonly string[],
  exponent: number,
  marks: readonly string[],
  /** The line amount of the row, when it has one. */
  line: number | null = null,
): CodedLabel {
  const words = label.map(trimWord);
  let numberAt = -1;
  let itemNumber: string | null = null;
  for (let i = 0; i < words.length && i < ITEM_NUMBER_REACH; i += 1) {
    const n = itemNumberWord(words[i] ?? '');
    // D9: a short number (up to 3 digits) that ends a name right before the amount is part of
    // the name (`Tomatoes 400`, `Item 100`). A longer one is a product code (`Grapes 0071234`).
    if (
      n !== null &&
      n.length <= 3 &&
      i > 0 &&
      i === words.length - 1 &&
      letterCount(words.slice(0, i).join('')) >= 3
    ) {
      break;
    }
    if (n !== null) {
      itemNumber = n;
      numberAt = i;
      break;
    }
  }
  let quantity = 1;
  let quantitySeen = false;
  let quantityAtIndex = -1;
  for (let i = numberAt + 1; i < words.length; i += 1) {
    const q = quantityAt(words, i);
    if (q !== null) {
      quantity = q.quantity;
      quantitySeen = true;
      quantityAtIndex = i;
      break;
    }
    // A lone `x` after the item number: the count was lost, it is one.
    if (numberAt >= 0 && (words[i] === 'x' || words[i] === 'X')) {
      quantitySeen = true;
      quantityAtIndex = i;
      break;
    }
  }
  let unit: number | null = null;
  let unitAt = -1;
  const from = Math.max(numberAt, quantityAtIndex) + 1;
  for (let i = words.length - 1; i >= from && i >= words.length - UNIT_REACH; i -= 1) {
    const p = readPriceWord(words[i] ?? '', exponent, marks);
    if (p !== null && !p.negative && p.code === null) {
      unit = p.minor;
      unitAt = i;
      break;
    }
  }
  // D4: a table row, `Bananas 2 0.50 [0%] 1.00`: a bare count right before the unit price. It
  // wins over a count read earlier in the name (`Screws 4x40 2 3.45 6.90`) that does not give
  // the line.
  const unread =
    !quantitySeen || (unit !== null && line !== null && quantity * unit !== Math.abs(line));
  if (unread && unitAt > numberAt + 1 && line !== null) {
    const count = Number(words[unitAt - 1] ?? '');
    const word = words[unitAt - 1] ?? '';
    const isCount = word.length >= 1 && word.length <= 2 && [...word].every((ch) => isDigit(ch));
    if (isCount && count >= 1 && unit !== null && count * unit === Math.abs(line)) {
      return {
        itemNumber,
        quantity: count,
        quantitySeen: true,
        unit,
        before: label.slice(0, numberAt >= 0 ? numberAt : unitAt - 1),
      };
    }
  }
  const nameEnd =
    numberAt >= 0
      ? numberAt
      : quantityAtIndex >= 0
        ? quantityAtIndex
        : unit !== null
          ? unitAt
          : words.length;
  return { itemNumber, quantity, quantitySeen, unit, before: label.slice(0, nameEnd) };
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
  const source = readSource(input).lines;
  const rows: Row[] = buildRows(source);
  const size = pictureSize(input);
  /** The place of a line from its OCR lines: their boxes joined, on this page. */
  const placeOf = (indexes: readonly number[]): LinePlace | null => {
    if (size === null) return null;
    let box: NormBox | null = null;
    for (const i of indexes) {
      const b = source[i]?.box ?? null;
      const norm = b === null ? null : normaliseBox(b, size.width, size.height);
      if (norm !== null) box = box === null ? norm : unionBox(box, norm);
    }
    return box === null ? null : { page, box };
  };
  /** The read of each row, for the end of the totals block. */
  const kinds: LayoutRow['t'][] = [];
  /** Rows that read a printed total, with the amount. */
  const totalRows: { row: number; minor: number }[] = [];
  const lines: LayoutLine[] = [];
  let totals: {
    -readonly [K in keyof LayoutTotals]: LayoutTotals[K];
  } = { ...EMPTY_TOTALS, taxGroups: [] };
  const groups: LayoutTaxGroup[] = [];
  let closed = false;
  let hasEnd = false;
  let inTable = false;
  let codedRows = 0;
  /** Lines with a tax code and no other sign of the coded form. */
  const plainCoded: number[] = [];
  /** The last name row not yet used, and its row index. */
  let pendingName: {
    name: string;
    row: number;
    lines: readonly number[];
    confidence: number | null;
  } | null = null;
  let lastItem = -1;
  let pendingKw: { kw: 'total' | 'excl' | 'tax' | 'payment'; row: number } | null = null;
  /** The split readings (`45 4.75`) of the total and the payment that were kept. */
  let totalSplit: number | null = null;
  let paymentSplit: number | null = null;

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
      read =
        pendingKw.kw === 'total' || pendingKw.kw === 'payment'
          ? { t: pendingKw.kw, minor: read.line, split: null }
          : { t: pendingKw.kw, minor: read.line };
    }
    pendingKw = null;
    kinds[r] = read.t;
    if (read.t === 'total') totalRows.push({ row: r, minor: read.minor });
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
        if (!closed)
          pendingName = { name: read.name, row: r, lines: row.lines, confidence: row.confidence };
        break;
      case 'taxhead':
        inTable = true;
        hasEnd = true;
        closed = closed || lines.length > 0;
        break;
      case 'taxrow':
        // Outside a tax table (no header above it), a row is a tax row only when its amounts
        // agree with its rate: "21.9% 32.52" is an item row read badly.
        if (!inTable && read.group.taxMinor === null) break;
        hasEnd = true;
        closed = closed || lines.length > 0;
        groups.push(read.group);
        break;
      case 'total':
        hasEnd = true;
        closed = true;
        // The largest total, the last of equals: a card slip may repeat it.
        if (totals.totalMinor === null || read.minor >= totals.totalMinor) {
          totals.totalMinor = read.minor;
          totalSplit = read.split;
        }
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
        if (read.minor > 0) {
          totals.paymentMinor = read.minor;
          paymentSplit = read.split;
        }
        break;
      case 'count':
        if (read.count === null) break;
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
        else if (read.code !== null && read.line > 0) plainCoded.push(lines.length);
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
          place: placeOf(sourceLines),
        });
        if (!negative) lastItem = lines.length - 1;
        break;
      }
    }
  }
  // A "subtotal" equal to the total on a receipt with tax is a total with the tax in it (D4):
  // it is no total before tax.
  if (
    totals.totalExclMinor !== null &&
    totals.totalExclMinor === totals.totalMinor &&
    (totals.taxMinor ?? 0) > 0
  ) {
    totals.totalExclMinor = null;
  }
  totals = { ...totals, taxGroups: groups };
  // A total read with a gap inside its number (`45 4.75`): the joined reading is kept when the
  // printed parts confirm it, the total before tax plus the tax, or the gross of every group.
  const confirmed = confirmedTotals(totals);
  if (
    totalSplit !== null &&
    confirmed.includes(totalSplit) &&
    !confirmed.includes(totals.totalMinor ?? -1)
  )
    totals.totalMinor = totalSplit;
  if (
    paymentSplit !== null &&
    confirmed.includes(paymentSplit) &&
    !confirmed.includes(totals.paymentMinor ?? -1)
  )
    totals.paymentMinor = paymentSplit;
  // Lines with a tax code that the page's own tax table names fit this layout too, with no item
  // number or quantity (`Milk 1.10 A` over a table `A 0% ...`): D8.
  const tableCodes = new Set(groups.flatMap((g) => (g.code === null ? [] : [g.code])));
  if (tableCodes.size > 0) {
    for (const k of plainCoded) if (tableCodes.has(lines[k]?.taxCode ?? '')) codedRows += 1;
  }
  return {
    lines,
    totals,
    hasEnd,
    codedRows,
    aspect: size === null ? null : size.height / size.width,
    totalsEnd: totalsEndOf(rows, source, kinds, totalRows, totals.totalMinor, size),
  };
}

/** Totals with tax that the printed parts give: before tax plus tax, and the group grosses. */
function confirmedTotals(totals: LayoutTotals): number[] {
  const out: number[] = [];
  const groups = totals.taxGroups;
  const groupTax = groups.every((g) => g.taxMinor !== null)
    ? groups.reduce((a, g) => a + (g.taxMinor ?? 0), 0)
    : null;
  const tax = totals.taxMinor ?? (groups.length > 0 ? groupTax : null);
  if (totals.totalExclMinor !== null && tax !== null) out.push(totals.totalExclMinor + tax);
  if (groups.length > 0 && groups.every((g) => g.grossMinor !== null)) {
    out.push(groups.reduce((a, g) => a + (g.grossMinor ?? 0), 0));
  }
  return out;
}

/** The size of the picture of an OCR page, when it gives a usable one. */
function pictureSize(input: OcrPage | string): { width: number; height: number } | null {
  if (typeof input !== 'object' || input === null) return null;
  const { width, height } = input;
  if (typeof width !== 'number' || typeof height !== 'number') return null;
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
    ? { width, height }
    : null;
}

/** The height a row's OCR lines cover, in picture pixels. Null when no line has a box. */
function rowSpan(
  row: Row | undefined,
  source: readonly { box: OcrBox | null }[],
): { y0: number; y1: number } | null {
  let span: { y0: number; y1: number } | null = null;
  for (const i of row?.lines ?? []) {
    const b = source[i]?.box ?? null;
    if (b === null) continue;
    span =
      span === null
        ? { y0: b.y0, y1: b.y1 }
        : { y0: Math.min(span.y0, b.y0), y1: Math.max(span.y1, b.y1) };
  }
  return span;
}

/** Share of the taller height that two rows must share to be pieces of one printed line. */
const SAME_LINE_SHARE = 0.8;

/** True when two rows cover nearly the same height: one printed line read as two pieces. */
function sameHeight(a: { y0: number; y1: number }, b: { y0: number; y1: number }): boolean {
  const shared = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  const taller = Math.max(a.y1 - a.y0, b.y1 - b.y0);
  return taller > 0 && shared >= taller * SAME_LINE_SHARE;
}

/** Rows that belong to the totals block when they come right under the total. */
const TOTALS_BLOCK: ReadonlySet<LayoutRow['t']> = new Set([
  'total',
  'excl',
  'tax',
  'taxhead',
  'taxrow',
  'count',
  'savings',
]);

/**
 * The bottom of the totals block, normalised (04 Algorithms 3.12): the first row that printed the
 * total (a card slip may repeat it lower down), and the totals rows right under it (total before
 * tax, tax, the tax table, the item count, the savings). Any other row ends the block: a payment
 * row, a card slip, a message. Null when no total was read or the page has no size.
 */
function totalsEndOf(
  rows: readonly Row[],
  source: readonly { box: OcrBox | null }[],
  kinds: readonly LayoutRow['t'][],
  totalRows: readonly { row: number; minor: number }[],
  total: number | null,
  size: { width: number; height: number } | null,
): number | null {
  if (size === null || total === null) return null;
  const first = totalRows.find((t) => t.minor === total);
  if (first === undefined) return null;
  /** The rows from `from` on that are printed on the same height as row `from` (OCR pieces). */
  const sameLine = (from: number): number => {
    const top = rowSpan(rows[from], source);
    let end = from;
    while (top !== null && end + 1 < rows.length) {
      const next = rowSpan(rows[end + 1], source);
      if (next === null || !sameHeight(top, next)) break;
      end += 1;
    }
    return end;
  };
  let last = first.row;
  // A printed line the reader cut into pieces gives several rows on one height (`TOTAL NUMBER
  // ITEMS` and `R OF SOLD = 6`): it is in the block when one of its pieces is.
  while (last + 1 < rows.length) {
    const end = sameLine(last + 1);
    let inBlock = false;
    for (let r = last + 1; r <= end; r += 1) {
      if (TOTALS_BLOCK.has(kinds[r] as LayoutRow['t'])) inBlock = true;
    }
    if (!inBlock) break;
    last = end;
  }
  let bottom: number | null = null;
  for (let r = first.row; r <= last; r += 1) {
    for (const i of rows[r]?.lines ?? []) {
      const b = source[i]?.box ?? null;
      const norm = b === null ? null : normaliseBox(b, size.width, size.height);
      if (norm !== null) bottom = bottom === null ? norm.y1 : Math.max(bottom, norm.y1);
    }
  }
  return bottom;
}
