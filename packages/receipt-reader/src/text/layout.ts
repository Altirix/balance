import { currencyExponent, isCurrencyCode, ReceiptError } from '@balance/core';
import { MAX_MINOR_AMOUNT, SCAN_MAX_ITEMS } from '@balance/schema';
import {
  analyzeRow,
  compilePhrases,
  matchKeyword,
  phraseIn,
  prepareLocale,
  type Phrase,
  type PreparedLocale,
  type RowShape,
} from './analyze';
import { isRateWord, joinSplitDecimals, parseAmountWord, type TextAmount } from './amount';
import { cleanName } from './clean';
import type { ReceiptLayoutWords } from './locale';
import { localeTable } from './locale';
import type { ReceiptLayoutPage, LayoutLine, LayoutTotals, LayoutTaxGroup } from './layout-types';
import { EMPTY_TOTALS } from './layout-types';
import { buildRows, readSource, type Row } from './rows';
import { normaliseBox, unionBox, type LinePlace, type NormBox } from './position';
import type { OcrBox, OcrPage, ReceiptTextOptions } from './types';
import {
  digitCount,
  foldWords,
  isDigit,
  isPunctuation,
  isUpper,
  letterCount,
  letterWords,
  lowerConfidence,
  splitWords,
} from './words';

/*
 * The receipt layout reader (D33, 04 Algorithms section 3.10), the one reader for every receipt.
 * Many shop receipts print each line as a name row, then a row with the item number, the
 * quantity, the unit price, the line amount, and a tax code letter:
 *
 *   PITD MEDJOOL DATE
 *   539496   1x   8.99      8.99 Z
 *   IRC ORGANIC PITTED
 *   699135   1x   4.50      4.50-Z      <- a coupon: trailing minus, linked to the item above
 *
 * The same reader takes the one-row form ("Milk 1.10 Z") and plain rows without codes, read by
 * analyzeRow ("2 x Tea 3.00", a discount under an item, a name wrapped over two rows). It also
 * reads the tip, service and discount rows and the totals block: the total, the total before
 * tax, the tax amount, the tax table, the printed item count, and the savings and coupon count.
 * Card slip rows close the item list and nothing of them is kept.
 *
 * Pure: no I/O. Never throws on any text (only on an unknown currency, a bug of the caller).
 */

/** Letters and digits that OCR gives for a tax code letter, and the letter they stand for. */
const CODE_CONFUSABLE: Readonly<Record<string, string>> = { '7': 'Z', '2': 'Z' };

/** Most digits of an item number. A longer number is never kept (it may be a card number). */
const MAX_ITEM_NUMBER_DIGITS = 8;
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
/** Letters a name right of the item number needs (`0123456 MILK 1L 1.19`). */
const MIN_NUMBERED_NAME_LETTERS = 4;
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

function foldSet(list: readonly string[]): Set<string> {
  return new Set(list.flatMap((w) => foldWords(w)));
}

const PREPARED = new WeakMap<ReceiptLayoutWords, PreparedLayout>();

function prepareLayout(base: PreparedLocale): PreparedLayout {
  const words = base.table.layout;
  const cached = PREPARED.get(words);
  if (cached !== undefined) return cached;
  const prepared: PreparedLayout = {
    base,
    paymentBlock: compilePhrases(words.paymentBlock),
    markers: compilePhrases(words.markers),
    itemCount: compilePhrases(words.itemCount),
    savings: compilePhrases(words.savings),
    coupons: compilePhrases(words.coupons),
    taxTableHeader: foldSet(words.taxTableHeader),
    taxWords: foldSet(words.taxWords),
    exclWords: foldSet(words.exclWords),
  };
  PREPARED.set(words, prepared);
  return prepared;
}

function hasPhrase(folded: readonly string[], list: readonly Phrase[]): boolean {
  return list.some((phrase) => phraseIn(folded, phrase, folded.length - phrase.words.length));
}

/** Capital letters that OCR gives for a digit (B for 8, O for 0, S for 5, I for 1). */
const DIGIT_LOOKALIKES = 'BOSI';

/** An amount word with what may be glued to it: a sign and a code letter. */
interface PriceWord {
  /** Positive minor units. */
  readonly minor: number;
  readonly negative: boolean;
  readonly code: string | null;
  /** True when OCR letters in it were read as digits (`4.l9`). */
  readonly corrected?: boolean;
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
  // With no decimals a letter that looks like a digit is a digit read badly (`1281B`), no code.
  const digitLike = exponent === 0 && DIGIT_LOOKALIKES.includes(last ?? '');
  if (s.length >= 3 && isUpper(last) && !digitLike && (isDigit(before) || before === '-')) {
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
): { minor: number; negative: boolean; corrected?: boolean } | null {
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
  return {
    minor: Math.abs(read.minor),
    negative: negative || read.minor < 0,
    ...(read.corrected ? { corrected: true } : {}),
  };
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

type ExtraKind = 'tip' | 'service' | 'discount';

type LayoutRow =
  | { readonly t: 'skip' }
  /** A card slip row: closes the item list. Nothing is kept. */
  | { readonly t: 'block' }
  | { readonly t: 'marker' }
  /** The column header of the item list (`Qty Description Price`). */
  | { readonly t: 'colhead' }
  /** Starts a block of suggested tips, which are not part of the bill. */
  | { readonly t: 'suggest' }
  | {
      readonly t: 'name';
      readonly name: string;
      /** Looks like header or footer text (an address, a date): never joined to another name. */
      readonly noise: boolean;
      /** Goes on with the item above: `+ mushy peas`, `no butter`, a lower case start. */
      readonly more: boolean;
    }
  /** Only a quantity or weight form (`2 x 1.50`, `0.452 kg @ 0.95/kg 0.43`), with no name. */
  | {
      readonly t: 'qty';
      readonly quantity: number;
      readonly unit: number | null;
      /** The line total printed on the row, or the product. */
      readonly line: number;
      readonly printed: boolean;
      readonly corrected: boolean;
    }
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
      /** True when the amount was read only after fixing OCR letters in it. */
      readonly corrected?: boolean;
    }
  | { readonly t: 'taxhead' }
  /** A total or payment label whose amount is on the next row. */
  | { readonly t: 'kwhead'; readonly kw: 'total' | 'excl' | 'tax' | 'payment' | ExtraKind }
  /**
   * A tip, a service charge or fee, or a discount. `summary` for a sum of the discounts above,
   * which counts only when no discount was read.
   */
  | {
      readonly t: 'extra';
      readonly kind: ExtraKind;
      readonly minor: number;
      readonly summary: boolean;
      /** Printed with a minus: under an item, a discount of that item. */
      readonly negative: boolean;
      readonly code: string | null;
      readonly label: string;
    }
  | { readonly t: 'taxrow'; readonly group: LayoutTaxGroup }
  /**
   * `split`: the amount with a short number right before it joined in front (`45 4.75` as
   * 454.75), when the reader may have set a gap inside the number. Kept only when the totals
   * confirm it.
   */
  | { readonly t: 'total'; readonly minor: number; readonly split: number | null }
  | { readonly t: 'excl'; readonly minor: number }
  /** `included`: the label says the tax is in the prices (`incl. VAT`). */
  | { readonly t: 'tax'; readonly minor: number; readonly included?: boolean }
  | { readonly t: 'payment'; readonly minor: number; readonly split: number | null }
  | { readonly t: 'count'; readonly count: number | null }
  /**
   * B1: an account balance of a bill, before (`open`) or after (`close`) this bill. `minor` is
   * signed: what the account owes, so a credit is negative (`Credit £24.88` is -2488). The sign
   * of an opening balance is printed differently by each supplier, so it is kept as printed.
   */
  | { readonly t: 'balance'; readonly which: 'open' | 'close'; readonly minor: number }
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

/** The first percent word of the row and its rate (basis points), or null. */
function firstRate(words: readonly string[]): { at: number; rate: number } | null {
  for (let i = 0; i < words.length; i += 1) {
    const rate = percentWord(words[i] ?? '');
    if (rate !== null) return { at: i, rate };
  }
  return null;
}

/** The one letter tax code in the two words before the rate, or null. */
function codeBefore(words: readonly string[], at: number): string | null {
  for (let i = at - 1; i >= 0 && i >= at - 2; i -= 1) {
    const w = words[i] ?? '';
    const c = w.length === 1 ? codeWord(w) : null;
    if (c !== null) return c;
  }
  return null;
}

/** Net, tax and gross of a tax row. */
interface GroupAmounts {
  readonly net: number;
  readonly tax: number | null;
  readonly gross: number | null;
}

/** Three amounts: one is the sum of the other two. */
function threeAmounts(amounts: readonly number[]): GroupAmounts | null {
  if (amounts.length < 3) return null;
  const [a, b, c] = amounts.slice(-3) as [number, number, number];
  if (a + b === c) return { net: a, tax: b, gross: c };
  if (a + c === b) return { net: a, tax: c, gross: b };
  if (b + c === a) return { net: b, tax: c, gross: a };
  return null;
}

/** Two amounts: the tax is the rate of the net, in either order, or of the gross. */
function twoAmounts(amounts: readonly number[], rate: number): GroupAmounts | null {
  if (amounts.length < 2) return null;
  const [a, b] = amounts.slice(-2) as [number, number];
  if (rate === 0) return b === 0 ? { net: a, tax: 0, gross: a } : null;
  if (near(b, taxOn(a, rate), TAX_ROW_SLACK)) return { net: a, tax: b, gross: a + b };
  if (near(b, taxOn(a - b, rate), TAX_ROW_SLACK)) return { net: a - b, tax: b, gross: a };
  if (near(a, taxOn(b, rate), TAX_ROW_SLACK)) return { net: b, tax: a, gross: a + b };
  return null;
}

/** One amount: the net when the row is short (the tax column was not read). */
function oneAmount(amounts: readonly number[], rate: number): GroupAmounts | null {
  if (amounts.length !== 1) return null;
  const a = amounts[0] as number;
  return rate === 0 ? { net: a, tax: 0, gross: a } : { net: a, tax: null, gross: null };
}

/** A tax table row: a code, a rate, and the amounts after it. */
function taxRow(
  printed: readonly string[],
  exponent: number,
  marks: readonly string[],
): LayoutTaxGroup | null {
  const words = joinPercent(printed);
  const found = firstRate(words);
  // The rate is the second word (after the code), maybe after one junk word.
  if (found === null || found.at < 1 || found.at > 2) return null;
  const { at, rate } = found;
  const amounts: number[] = [];
  for (const w of words.slice(at + 1)) {
    const p = readPriceWord(w, exponent, marks);
    if (p !== null && !p.negative) amounts.push(p.minor);
  }
  if (amounts.length === 0) return null;
  // "20% off 2.00" is no tax row, nor "1% 16.49 16.49 A" (an OCR "1x"): a tax row starts with
  // its code letter.
  const code = codeBefore(words, at);
  if (code === null) return null;
  const read = threeAmounts(amounts) ?? twoAmounts(amounts, rate) ?? oneAmount(amounts, rate);
  if (read === null) return null;
  return {
    code,
    rateBasisPoints: rate,
    netMinor: read.net,
    taxMinor: read.tax,
    grossMinor: read.gross,
  };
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

/** The savings row: the amount saved and the coupon count printed with it. */
function readSavings(
  words: readonly string[],
  exponent: number,
  layout: PreparedLayout,
): LayoutRow {
  const marks = layout.base.table.decimalMarks;
  let amount: number | null = null;
  let coupons: number | null = null;
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i] ?? '';
    const p: PriceWord | null = amount === null ? readPriceWord(w, exponent, marks) : null;
    if (p !== null) {
      amount = p.minor;
      continue;
    }
    if (i > 0 && hasPhrase(foldWords(w), layout.coupons)) {
      coupons = countIn(words.slice(0, i)) ?? coupons;
    }
  }
  return amount === null ? { t: 'skip' } : { t: 'savings', minor: amount, coupons };
}

/** The line amount at the end of a row, with its code and sign. */
interface RowTail {
  readonly price: PriceWord;
  /** Index of the amount word, or of the `-` before it. */
  readonly start: number;
  readonly code: string | null;
  readonly negative: boolean;
}

/**
 * The tail: the line amount (signed), then maybe a code, then maybe junk from the table around
 * the paper (`8.99 7 EEE`). The amount is the rightmost price word among the last words, with only
 * a code, signs, and words without digits after it.
 */
function rowTail(
  words: readonly string[],
  exponent: number,
  marks: readonly string[],
): RowTail | null {
  for (let k = words.length - 1; k >= 0 && k >= words.length - TAIL_WORDS; k -= 1) {
    const w = words[k] ?? '';
    const price = readPriceWord(w, exponent, marks);
    if (price !== null) {
      const after =
        price.code === null ? codeAfter(words, k + 1) : { code: price.code, negative: false };
      const minusBefore = words[k - 1] === '-';
      return {
        price,
        start: minusBefore ? k - 1 : k,
        code: after.code,
        negative: after.negative || minusBefore,
      };
    }
    const tailish = w.length === 1 || digitCount(w) === 0 || (w.length === 2 && w[0] === '-');
    if (!tailish) return null;
  }
  return null;
}

/** The code after the amount (`A`, `-A`, `- A`), and whether a minus sign came with it. */
function codeAfter(
  words: readonly string[],
  from: number,
): { code: string | null; negative: boolean } {
  let k = from;
  let negative = false;
  if (words[k] === '-') {
    negative = true;
    k += 1;
  }
  const w = words[k] ?? '';
  if (w.length === 2 && w[0] === '-') {
    const c = codeWord(w.slice(1));
    return c === null ? { code: null, negative } : { code: c, negative: true };
  }
  return { code: codeWord(w), negative };
}

/**
 * An item number, a quantity, and a unit price, but the line amount is unreadable (`6AT`, `£487`):
 * the line is the quantity times the unit price. A coupon prints a positive unit price, so the
 * negative is the second reading.
 */
function unreadLine(
  words: readonly string[],
  exponent: number,
  marks: readonly string[],
): LayoutRow | null {
  const form = codedLabel(words, exponent, marks);
  if (!form.quantitySeen || form.unit === null) return null;
  const product = form.unit * form.quantity;
  if (product <= 0 || product > MAX_MINOR_AMOUNT) return null;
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

/** No amount: a heading, a marker, a name, or a keyword without its amount. */
function readNoAmount(
  text: string,
  words: readonly string[],
  folded: readonly string[],
  exponent: number,
  layout: PreparedLayout,
): LayoutRow {
  if (hasPhrase(folded, layout.markers) || starRun(text)) return { t: 'marker' };
  const header = folded.filter((w) => layout.taxTableHeader.has(w)).length;
  if (header >= 2 && folded.some((w) => layout.taxWords.has(w)) && words.length <= 8) {
    return { t: 'taxhead' };
  }
  const unread = unreadLine(words, exponent, layout.base.table.decimalMarks);
  if (unread !== null) return unread;
  if (letterCount(text) < 3) return { t: 'skip' };
  const kw = matchKeyword(folded, layout.base);
  if (kw === 'suggest') return { t: 'suggest' };
  if (kw === 'note' || kw === 'balance_open' || kw === 'balance_close') return { t: 'skip' };
  if (kw === 'payment' || kw === 'tip' || kw === 'service' || kw === 'discount') {
    return { t: 'kwhead', kw };
  }
  if (kw === 'total' || kw === 'subtotal' || kw === 'tax') {
    const excl = kw === 'subtotal' || folded.some((w) => layout.exclWords.has(w));
    return { t: 'kwhead', kw: excl ? 'excl' : kw === 'tax' ? 'tax' : 'total' };
  }
  const name = nameText(text);
  return name === '' ? { t: 'skip' } : { t: 'name', name, noise: false, more: false };
}

/** Keyword rows with an amount: total, total before tax, tax, payment. Null for other rows. */
function readKeywordRow(
  words: readonly string[],
  tail: RowTail,
  label: { readonly text: string; readonly folded: readonly string[] },
  exponent: number,
  layout: PreparedLayout,
): LayoutRow | null {
  const kw = label.folded.length > 0 ? matchKeyword(label.folded, layout.base) : null;
  if (kw === null || letterCount(label.text) < 2) return null;
  const minor = tail.price.minor;
  const split = (): number | null =>
    splitTotal(words, tail.start, exponent, layout.base.table.decimalMarks);
  switch (kw) {
    case 'payment':
      return { t: 'payment', minor, split: split() };
    case 'subtotal':
      return { t: 'excl', minor };
    case 'total':
      if (label.folded.some((w) => layout.exclWords.has(w))) return { t: 'excl', minor };
      return { t: 'total', minor, split: split() };
    case 'tax':
      // `TOTAL EXC VAT`, `VAT EXCL`: the total before tax, never the tax (as with no amount).
      if (label.folded.some((w) => layout.exclWords.has(w))) return { t: 'excl', minor };
      return {
        t: 'tax',
        minor,
        included: letterWords(label.text).some((w) => layout.base.included.has(w)),
      };
    case 'tip':
    case 'service':
    case 'discount':
    case 'discount_summary': {
      const kind = kw === 'discount_summary' ? 'discount' : kw;
      const summary = kw === 'discount_summary';
      const negative = tail.price.negative || tail.negative;
      return { t: 'extra', kind, minor, summary, negative, code: tail.code, label: label.text };
    }
    case 'suggest':
      return { t: 'suggest' };
    case 'balance_open':
    case 'balance_close': {
      const negative = tail.price.negative || tail.negative;
      // `Credit £24.88` or `£24.88 CR`, anywhere on the row.
      const credit = letterWords(words.join(' ')).some((w) => w === 'credit' || w === 'cr');
      const owed = negative || (kw === 'balance_close' && credit) ? -minor : minor;
      return { t: 'balance', which: kw === 'balance_open' ? 'open' : 'close', minor: owed };
    }
    case 'info':
    case 'noise':
    case 'note':
      return { t: 'skip' };
    default:
      return null;
  }
}

/** The item number form: [item number] [quantity] [unit price] amount [code]. */
function readLineRow(
  label: readonly string[],
  lineMinor: number,
  code: string | null,
  exponent: number,
  marks: readonly string[],
): LayoutRow {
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
  // One row: the name and its amount.
  const name = nameText(form.before.join(' '));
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

/** The readings that the plain row rules may add to. */
const PLAIN_READS: ReadonlySet<LayoutRow['t']> = new Set([
  'name',
  'skip',
  'line',
  'kwhead',
  'total',
  'excl',
  'tax',
  'payment',
]);

/**
 * Reads one row on its own. The caller tells a tax table row from the rows around it. Rows
 * without an item number are read again by the plain row rules (analyze.ts): a quantity or
 * weight form, a column header, a name that goes on with the item above, an amount with OCR
 * letters in it.
 */
function readLayoutRow(text: string, exponent: number, layout: PreparedLayout): LayoutRow {
  const read = readRowWords(text, exponent, layout);
  const coded = read.t === 'line' && read.itemNumber !== null && read.name !== null;
  const plain = !coded && PLAIN_READS.has(read.t);
  return plain ? withPlainForms(read, analyzeRow(text, exponent, layout.base), text) : read;
}

/** The currency printed with the amount of a row (`EUR 10.00`, `£1.45`), or null. */
function printedCurrency(text: string, exponent: number, layout: PreparedLayout): string | null {
  const shape = analyzeRow(text, exponent, layout.base);
  const amount =
    shape.t === 'item' || shape.t === 'price' || shape.t === 'kw' ? shape.amount : null;
  return amount?.code ?? null;
}

/** A keyword and its signed amount as one row, or null when the amount does not fit it. */
function keywordAmount(kw: KeywordHead, signed: number): LayoutRow | null {
  if (kw === 'tip' || kw === 'service' || kw === 'discount') {
    const minor = Math.abs(signed);
    return {
      t: 'extra',
      kind: kw,
      minor,
      summary: false,
      negative: signed < 0,
      code: null,
      label: '',
    };
  }
  if (signed <= 0) return null;
  return kw === 'total' || kw === 'payment'
    ? { t: kw, minor: signed, split: null }
    : { t: kw, minor: signed };
}

/** A row read again by the plain row rules: what they add to the coded reading. */
function withPlainForms(read: LayoutRow, shape: RowShape, text: string): LayoutRow {
  switch (shape.t) {
    case 'colhead':
      return read.t === 'line' ? read : { t: 'colhead' };
    case 'name':
      return plainName(read, shape);
    case 'qty':
    case 'weight':
      return plainQuantity(read, shape);
    case 'item':
      return plainItem(read, shape, text);
    case 'kw':
      return plainKeyword(read, shape.amount);
    case 'price':
      return read.t === 'name' || read.t === 'skip'
        ? { ...plainLine(shape.amount), name: null }
        : read;
    default:
      return read;
  }
}

function plainName(read: LayoutRow, shape: Extract<RowShape, { t: 'name' }>): LayoutRow {
  // A number in front of address words is no line amount (`12 Example Road`).
  const words = read.t === 'line' && !read.coded && read.name === null && shape.noise;
  if (read.t !== 'name' && !words) return read;
  const more = shape.modifier || shape.lowerStart;
  const name = read.t === 'name' ? read.name : shape.name;
  return { t: 'name', name, noise: shape.noise, more };
}

function plainQuantity(
  read: LayoutRow,
  shape: Extract<RowShape, { t: 'qty' | 'weight' }>,
): LayoutRow {
  // A coded row that prints its line amount keeps the coded reading, with its tax code.
  if (read.t === 'line' && read.coded && shape.printed) {
    if (shape.t === 'weight' || shape.unit * shape.quantity !== read.line) return read;
    return { ...read, quantity: shape.quantity, unit: shape.unit, alt: null };
  }
  return {
    t: 'qty',
    quantity: shape.t === 'qty' ? shape.quantity : 1,
    unit: shape.t === 'qty' ? shape.unit : null,
    line: shape.amount.minor,
    printed: shape.printed,
    corrected: shape.amount.corrected,
  };
}

/**
 * A keyword whose amount the coded reading could not read (`Total 1O.00`), or cut at an OCR
 * letter (`TOTAL 2474B`).
 */
function plainKeyword(read: LayoutRow, amount: TextAmount | null): LayoutRow {
  if (amount === null) return read;
  if (read.t === 'kwhead') return keywordAmount(read.kw, amount.minor) ?? read;
  const amounts =
    read.t === 'total' || read.t === 'excl' || read.t === 'tax' || read.t === 'payment';
  return amounts && amount.corrected && amount.minor > 0 ? { ...read, minor: amount.minor } : read;
}

/** A line of the plain row rules, with no item number. */
function plainLine(amount: TextAmount): Extract<LayoutRow, { t: 'line' }> {
  return {
    t: 'line',
    name: null,
    itemNumber: null,
    quantity: 1,
    unit: null,
    line: amount.minor,
    alt: null,
    code: null,
    coded: false,
    corrected: amount.corrected,
  };
}

/**
 * An item of the plain row rules. On a line the coded reading also read, only a quantity form
 * changes it (`2 x Cappuccino`, `Gyoza x2`, `1 Pain au chocolat`): the plain name is then a part
 * of the coded one. The coded reading keeps its tax code.
 */
function plainItem(
  read: LayoutRow,
  shape: Extract<RowShape, { t: 'item' }>,
  text: string,
): LayoutRow {
  if (read.t !== 'line') {
    if (shape.name === '') return read;
    return {
      ...plainLine(shape.amount),
      name: shape.name,
      quantity: shape.quantity,
      unit: shape.unit,
    };
  }
  // A name after an item number (`0123456 MILK 1L 1.19`), long enough not to be OCR noise.
  const named = read.name === null && letterCount(shape.name) >= MIN_NUMBERED_NAME_LETTERS;
  const inName = read.name !== null && read.name.includes(shape.name);
  const counted =
    inName && (read.name !== shape.name || shape.quantity !== 1 || shape.unit !== null);
  // The amount read is the line, or the unit price of a row with no line (`Latte 2 @ 3.50`).
  const amount = Math.abs(read.line);
  const same = amount === Math.abs(shape.amount.minor) || amount === shape.unit;
  // An OCR letter inside the amount, which the coded reading took for a code or cut it at
  // (`1096B` for 10968, `1,05l .02`).
  const fixed = !same && shape.amount.corrected && read.itemNumber === null && (named || inName);
  if (fixed) {
    const { name, quantity, unit } = shape;
    return {
      ...read,
      name,
      quantity,
      unit,
      line: shape.amount.minor,
      alt: null,
      code: null,
      corrected: true,
    };
  }
  // A tax code says shop receipt: a bare number in front of its name is a pack size (`10 Toast
  // Waffles`), not a count.
  const bareCount = shape.unit === null && !/\d\s*[x×@]|[x×@]\s*\d/i.test(text);
  if (read.code !== null && bareCount) return read;
  if (!(named || counted) || !same) return read;
  return {
    ...read,
    name: shape.name,
    quantity: shape.quantity,
    unit: shape.unit,
    line: Math.sign(read.line) * Math.abs(shape.amount.minor),
    alt: null,
    // The `x` of `3.50 x 2` is no tax code.
    code: shape.quantity !== 1 && read.code === 'X' ? null : read.code,
  };
}

/** Reads the words of one row: the coded reading. */
function readRowWords(text: string, exponent: number, layout: PreparedLayout): LayoutRow {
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
  // An unread count still marks the row, so the totals block reaches past it.
  const tail = rowTail(words, exponent, marks);
  const negative = tail !== null && (tail.price.negative || tail.negative);
  if (hasPhrase(folded, layout.itemCount)) return { t: 'count', count: countIn(words) };
  // A saving printed with a minus is the discount of the item above (`MULTIBUY SAVING -0.50`).
  // A printed sum of the discounts (`Total discount 1.00`) is read as a discount row too.
  const summary = matchKeyword(folded, layout.base) === 'discount_summary';
  if (hasPhrase(folded, layout.savings) && !negative && !summary) {
    return readSavings(words, exponent, layout);
  }
  const group = taxRow(words, exponent, marks);
  if (group !== null) return { t: 'taxrow', group };

  if (tail === null) return readNoAmount(text, words, folded, exponent, layout);
  const lineMinor = negative ? -tail.price.minor : tail.price.minor;
  // D4: a VAT rate column right before the line amount is no count (`3 £1.20 20% £3.60`).
  const start = tail.start;
  const end = start > 0 && isRateWord(words[start - 1] ?? '') ? start - 1 : start;
  const label = words.slice(0, end);
  const labelText = label.join(' ');
  const labelFolded = unglue(foldWords(labelText), layout);
  const keywordRow = readKeywordRow(
    words,
    tail,
    { text: labelText, folded: labelFolded },
    exponent,
    layout,
  );
  if (keywordRow !== null) return keywordRow;
  const line = readLineRow(label, lineMinor, tail.code, exponent, marks);
  return line.t === 'line' && tail.price.corrected === true ? { ...line, corrected: true } : line;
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
 * The item number among the first words, and its index. D9: a short number (up to 3 digits) that
 * ends a name right before the amount is part of the name (`Tomatoes 400`, `Item 100`). A longer
 * one is a product code (`Grapes 0071234`).
 */
function itemNumberIn(words: readonly string[]): { at: number; itemNumber: string | null } {
  for (let i = 0; i < words.length && i < ITEM_NUMBER_REACH; i += 1) {
    const n = itemNumberWord(words[i] ?? '');
    if (n === null) continue;
    const endsName =
      n.length <= 3 &&
      i > 0 &&
      i === words.length - 1 &&
      letterCount(words.slice(0, i).join('')) >= 3;
    return endsName ? { at: -1, itemNumber: null } : { at: i, itemNumber: n };
  }
  return { at: -1, itemNumber: null };
}

/** The quantity after the item number: its value, whether one was seen, and its index. */
function quantityIn(
  words: readonly string[],
  numberAt: number,
): { quantity: number; seen: boolean; at: number } {
  for (let i = numberAt + 1; i < words.length; i += 1) {
    const q = quantityAt(words, i);
    if (q !== null) return { quantity: q.quantity, seen: true, at: i };
    // A lone `x` after the item number: the count was lost, it is one.
    if (numberAt >= 0 && (words[i] === 'x' || words[i] === 'X')) {
      return { quantity: 1, seen: true, at: i };
    }
  }
  return { quantity: 1, seen: false, at: -1 };
}

/** The unit price: the last plain price word from `from` on, among the last words. */
function unitIn(
  words: readonly string[],
  from: number,
  exponent: number,
  marks: readonly string[],
): { unit: number | null; at: number } {
  for (let i = words.length - 1; i >= from && i >= words.length - UNIT_REACH; i -= 1) {
    const p = readPriceWord(words[i] ?? '', exponent, marks);
    if (p !== null && !p.negative && p.code === null) return { unit: p.minor, at: i };
  }
  return { unit: null, at: -1 };
}

/** A bare count of 1 or 2 digits right before the unit price that gives the line, or null. */
function countBeforeUnit(
  words: readonly string[],
  unitAt: number,
  unit: number,
  line: number,
): number | null {
  const word = words[unitAt - 1] ?? '';
  const count = Number(word);
  const isCount = word.length >= 1 && word.length <= 2 && [...word].every((ch) => isDigit(ch));
  return isCount && count >= 1 && count * unit === Math.abs(line) ? count : null;
}

/**
 * D12: an invoice table row, `Home Broadband 1 £20.83 £4.17 £25.00` (quantity, price ex VAT, VAT,
 * price): two or more prices right before the line amount, maybe a bare count before them. The
 * name ends before the columns. A column is the unit price only when the count times it gives the
 * line; a net or tax column is not. Null when fewer than two prices end the label.
 */
function priceColumns(
  words: readonly string[],
  lastAt: number,
  line: number,
  exponent: number,
  marks: readonly string[],
): { quantity: number; quantitySeen: boolean; unit: number | null; nameEnd: number } | null {
  const prices: number[] = [];
  let start = lastAt;
  while (start >= 0) {
    const p = readPriceWord(words[start] ?? '', exponent, marks);
    if (p === null || p.negative || p.code !== null) break;
    prices.push(p.minor);
    start -= 1;
  }
  if (prices.length < 2) return null;
  const word = words[start] ?? '';
  const isCount = word.length >= 1 && word.length <= 2 && [...word].every((ch) => isDigit(ch));
  const count = isCount && Number(word) >= 1 ? Number(word) : null;
  const nameEnd = count === null ? start + 1 : start;
  if (letterCount(words.slice(0, nameEnd).join('')) < 2) return null;
  const quantity = count ?? 1;
  const unit = prices.find((p) => p * quantity === Math.abs(line)) ?? null;
  return { quantity, quantitySeen: count !== null, unit, nameEnd };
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
  const { at: numberAt, itemNumber } = itemNumberIn(words);
  const q = quantityIn(words, numberAt);
  const { unit, at: unitAt } = unitIn(words, Math.max(numberAt, q.at) + 1, exponent, marks);
  // D4: a table row, `Bananas 2 0.50 [0%] 1.00`: a bare count right before the unit price. It
  // wins over a count read earlier in the name (`Screws 4x40 2 3.45 6.90`) that does not give
  // the line.
  const unread =
    !q.seen || (unit !== null && line !== null && q.quantity * unit !== Math.abs(line));
  if (unread && unitAt > numberAt + 1 && line !== null && unit !== null) {
    const count = countBeforeUnit(words, unitAt, unit, line);
    if (count !== null) {
      return {
        itemNumber,
        quantity: count,
        quantitySeen: true,
        unit,
        before: label.slice(0, numberAt >= 0 ? numberAt : unitAt - 1),
      };
    }
  }
  if (numberAt < 0 && !q.seen && line !== null && unit !== null) {
    const columns = priceColumns(words, unitAt, line, exponent, marks);
    if (columns !== null)
      return { itemNumber, ...columns, before: label.slice(0, columns.nameEnd) };
  }
  let nameEnd = words.length;
  if (numberAt >= 0) nameEnd = numberAt;
  else if (q.at >= 0) nameEnd = q.at;
  else if (unit !== null) nameEnd = unitAt;
  return {
    itemNumber,
    quantity: q.quantity,
    quantitySeen: q.seen,
    unit,
    before: label.slice(0, nameEnd),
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

type MutableTotals = { -readonly [K in keyof LayoutTotals]: LayoutTotals[K] };
type KeywordHead = Extract<LayoutRow, { t: 'kwhead' }>['kw'];
type LineRead = Extract<LayoutRow, { t: 'line' }>;
type QtyRead = Extract<LayoutRow, { t: 'qty' }>;
type ExtraRead = Extract<LayoutRow, { t: 'extra' }>;

/** Most rows of one wrapped item name. */
const MAX_NAME_ROWS = 3;

/** A name row not yet used. */
interface PendingName {
  readonly name: string;
  readonly row: number;
  readonly noise: boolean;
}

/** `2 x 1.50` on the row above its item, waiting for it. */
interface PendingQuantity {
  readonly quantity: number;
  readonly unit: number | null;
  readonly product: number;
  readonly row: number;
}

/** A tip, fee, or discount row, kept until the total it counts towards is known. */
interface ExtraRow {
  readonly kind: ExtraKind;
  readonly minor: number;
  readonly row: number;
  readonly summary: boolean;
}

function aligned(a: Row, b: Row): boolean {
  if (a.x0 === null || b.x0 === null || a.height === null || b.height === null) return false;
  return Math.abs(a.x0 - b.x0) <= Math.max(a.height, b.height);
}

function indented(child: Row, parent: Row): boolean {
  if (child.x0 === null || parent.x0 === null || parent.height === null) return false;
  return child.x0 - parent.x0 > parent.height / 2;
}

/**
 * A shop name or a heading is often all capitals, while the item under it is not ("CORNER CAFE",
 * then "Latte 3.50"). A wrapped item name keeps one style.
 */
function headingAbove(above: string, item: string): boolean {
  return above === above.toUpperCase() && item !== item.toUpperCase();
}

/** Reads the rows of one page in order: the lines, and the totals block. */
class LayoutWalker {
  /** The read of each row, for the end of the totals block. */
  readonly kinds: LayoutRow['t'][] = [];
  readonly totalRows: { row: number; minor: number }[] = [];
  readonly lines: LayoutLine[] = [];
  readonly totals: MutableTotals = { ...EMPTY_TOTALS, taxGroups: [] };
  readonly groups: LayoutTaxGroup[] = [];
  readonly extras: ExtraRow[] = [];
  /** OCR lines of rows in or under the item list that were not read. */
  readonly unread: number[] = [];
  /** Currencies printed with the line amounts and the total. */
  readonly currencies: string[] = [];
  hasEnd = false;
  /** The row of the first line, or null. */
  firstLineRow: number | null = null;
  /** The split readings (`45 4.75`) of the total and the payment that were kept. */
  totalSplit: number | null = null;
  paymentSplit: number | null = null;

  private closed = false;
  private inTable = false;
  private inSuggest = false;
  /** A column header was read: the item list has begun. */
  private header = false;
  private pendingNames: PendingName[] = [];
  /** Names of a run of name rows that the next price rows take in order. */
  private pairedNames: PendingName[] = [];
  /** The reading of each row on its own. */
  private reads: LayoutRow[] = [];
  private pendingQuantity: PendingQuantity | null = null;
  private lastItem = -1;
  /** The row of the last line, and whether it was coded. */
  private lastLine = { row: -2, coded: false };
  private pendingKw: { kw: KeywordHead; row: number } | null = null;

  constructor(
    private readonly rows: readonly Row[],
    private readonly exponent: number,
    private readonly layout: PreparedLayout,
    private readonly page: number,
    private readonly placeOf: (indexes: readonly number[]) => LinePlace | null,
  ) {}

  walk(): this {
    this.reads = this.rows.map((row) => readLayoutRow(row.text, this.exponent, this.layout));
    for (let r = 0; r < this.rows.length; r += 1) this.readRow(r);
    return this;
  }

  /** R5: a keyword label, and its amount on the next row. */
  private withKeyword(r: number, read: LayoutRow): LayoutRow {
    const kw = this.pendingKw;
    this.pendingKw = null;
    if (kw === null || kw.row !== r - 1 || read.t !== 'line') return read;
    if (read.name !== null || read.coded) return read;
    return keywordAmount(kw.kw, read.line) ?? read;
  }

  /** Marks the end of the item list once it has lines. */
  private closeAfterLines(): void {
    this.closed = this.closed || this.lines.length > 0;
  }

  /** A row of the totals block: it ends the item list. */
  private endRow(): void {
    this.hasEnd = true;
    this.closed = true;
  }

  private readRow(r: number): void {
    const row = this.rows[r] as Row;
    const read = this.withKeyword(r, this.reads[r] as LayoutRow);
    this.kinds[r] = read.t;
    // R6: the rows of a suggested tip block (`18% = 14.89`).
    if (this.inSuggest && row.text.includes('%')) return;
    this.inSuggest = false;
    if (read.t === 'total') this.totalRows.push({ row: r, minor: read.minor });
    if (read.t === 'total' || (read.t === 'line' && !this.closed)) {
      const code = printedCurrency(row.text, this.exponent, this.layout);
      if (code !== null && !this.currencies.includes(code)) this.currencies.push(code);
    }
    if (read.t === 'line') this.lineRow(r, row, read);
    else if (read.t === 'qty') this.quantityRow(r, row, read);
    else if (read.t === 'extra') this.extraRow(r, row, read);
    else if (!this.structureRow(r, row, read)) {
      this.flushNames();
      this.totalsRow(read);
    }
  }

  /** Rows that shape the list: headings, names, markers, the tax table. False for other rows. */
  private structureRow(r: number, row: Row, read: LayoutRow): boolean {
    switch (read.t) {
      case 'kwhead':
        this.pendingKw = { kw: read.kw, row: r };
        if (read.kw === 'payment') this.closeAfterLines();
        this.flushNames();
        return true;
      case 'skip':
        return true;
      case 'block':
        this.hasEnd = this.hasEnd || this.lines.length > 0;
        this.closeAfterLines();
        this.flushNames();
        return true;
      case 'marker':
        this.flushNames();
        return true;
      case 'colhead':
        // B3: rows right above a column header are headings of the table (`Talk`), never names.
        this.header = true;
        this.pendingNames = [];
        return true;
      case 'balance':
        this.hasEnd = true;
        this.closeAfterLines();
        this.flushNames();
        if (read.which === 'open') this.totals.openingBalanceMinor = read.minor;
        else this.totals.closingBalanceMinor = read.minor;
        return true;
      case 'suggest':
        this.inSuggest = true;
        this.flushNames();
        return true;
      case 'name':
        this.nameRow(r, row, read);
        return true;
      case 'taxhead':
        this.inTable = true;
        this.hasEnd = true;
        this.closeAfterLines();
        return true;
      case 'taxrow':
        // Outside a tax table (no header above it), a row is a tax row only when its amounts
        // agree with its rate: "21.9% 32.52" is an item row read badly.
        if (!this.inTable && read.group.taxMinor === null) return true;
        this.hasEnd = true;
        this.closeAfterLines();
        this.groups.push(read.group);
        return true;
      default:
        return false;
    }
  }

  private totalsRow(read: LayoutRow): void {
    const totals = this.totals;
    switch (read.t) {
      case 'total':
        // D1: a total above the first line (the summary of a digital receipt) leaves the list open.
        this.hasEnd = true;
        this.closeAfterLines();
        // The largest total, the last of equals: a card slip may repeat it.
        if (totals.totalMinor === null || read.minor >= totals.totalMinor) {
          totals.totalMinor = read.minor;
          this.totalSplit = read.split;
        }
        break;
      case 'excl':
        this.hasEnd = true;
        this.closeAfterLines();
        totals.totalExclMinor = read.minor;
        break;
      case 'tax':
        if (this.lines.length > 0 || this.closed) {
          this.endRow();
          totals.taxMinor = read.minor;
          if (read.included === true) totals.taxIncludedStated = true;
        }
        break;
      case 'payment':
        this.endRow();
        if (read.minor > 0) {
          totals.paymentMinor = read.minor;
          this.paymentSplit = read.split;
        }
        break;
      case 'count':
        if (read.count === null) break;
        this.endRow();
        totals.itemsSold = read.count;
        break;
      case 'savings':
        this.endRow();
        totals.savingsMinor = read.minor;
        if (read.coupons !== null) totals.couponCount = read.coupons;
        break;
      default:
        break;
    }
  }

  /**
   * R2: a name row. Under a plain line, a modifier or the rest of its name (`+ mushy peas`, a
   * lower case start, an indent) goes on with it; else it waits for its amount.
   */
  private nameRow(r: number, row: Row, read: Extract<LayoutRow, { t: 'name' }>): void {
    if (this.closed) return;
    const last = this.lines[this.lines.length - 1];
    const lastRow = this.rows[this.lastLine.row];
    const goesOn =
      last !== undefined &&
      lastRow !== undefined &&
      this.lastLine.row === r - 1 &&
      !this.lastLine.coded &&
      (read.more || indented(row, lastRow));
    if (goesOn) {
      this.extendLast({ name: cleanName(`${last.name} ${read.name}`) }, r);
      this.lastLine = { ...this.lastLine, row: r };
      return;
    }
    const names = [...this.pendingNames, { name: read.name, row: r, noise: read.noise }];
    this.dropNames(names.slice(0, -MAX_NAME_ROWS));
    this.pendingNames = names.slice(-MAX_NAME_ROWS);
  }

  /** Replaces fields of the last line and adds row `r` to its source lines. */
  private extendLast(fields: Partial<LayoutLine>, r: number): void {
    const at = this.lines.length - 1;
    const last = this.lines[at] as LayoutLine;
    const row = this.rows[r] as Row;
    const sourceLines = [...last.sourceLines, ...row.lines];
    this.lines[at] = {
      ...last,
      ...fields,
      sourceLines,
      confidence: lowerConfidence(last.confidence, row.confidence),
      place: this.placeOf(sourceLines),
    };
  }

  /**
   * The name rows above row `r` that belong to its line. The pending names it does not take are
   * rows that were not read.
   */
  private namesFor(r: number, read: LineRead | QtyRead): PendingName[] {
    const names = this.pendingNames;
    this.pendingNames = [];
    const used = this.chooseNames(r, read, names);
    this.dropNames(names.filter((n) => !used.includes(n)));
    return used;
  }

  /**
   * A line with no name takes the rows right above it (a coded line only the one row), and a run
   * of name rows over a run of as many price rows pairs them in order (split columns read one
   * after the other). A line with its
   * own name takes them only when they wrap onto it: in the item list, or lined up with it and not
   * a heading, or when the line goes on in lower case.
   */
  private chooseNames(
    r: number,
    read: LineRead | QtyRead,
    names: readonly PendingName[],
  ): PendingName[] {
    const own = read.t === 'line' ? read.name : null;
    const paired = this.pairedNames.shift();
    if (paired !== undefined && own === null) return [paired];
    this.pairedNames = [];
    const last = names[names.length - 1];
    if (last === undefined || r - last.row > NAME_REACH) return [];
    // Rows of one name follow one another.
    let from = names.length - 1;
    while (
      from > 0 &&
      (names[from] as PendingName).row - (names[from - 1] as PendingName).row === 1
    ) {
      from -= 1;
    }
    const run = names.slice(from);
    const inList = this.header || this.lines.length > 0;
    if (own === null) return this.namesOfUnnamed(r, read, run, inList);
    if (read.t !== 'line' || read.coded || last.row !== r - 1 || last.noise) return [];
    const above = this.rows[last.row] as Row;
    const lower = own[0] !== undefined && own[0] >= 'a' && own[0] <= 'z';
    const joins =
      inList || (aligned(above, this.rows[r] as Row) && !headingAbove(above.text, own)) || lower;
    if (!joins) return [];
    return inList ? run.slice(-(MAX_NAME_ROWS - 1)) : run.slice(-1);
  }

  /** The names of a line with no name of its own, from the run of name rows right above it. */
  private namesOfUnnamed(
    r: number,
    read: LineRead | QtyRead,
    run: PendingName[],
    inList: boolean,
  ): PendingName[] {
    // A coded row's name is the one row above it; rows over that are a heading or not read.
    if (read.t === 'line' && read.coded) return run.slice(-1);
    if (run.length > 1 && this.priceRun(r) === run.length) {
      this.pairedNames = run.slice(1);
      return run.slice(0, 1);
    }
    const row = this.rows[r] as Row;
    const joins =
      !run.some((n) => n.noise) &&
      (inList || run.every((n) => aligned(this.rows[n.row] as Row, row)));
    return joins ? run : run.slice(-1);
  }

  /** How many rows from `r` on are only an amount. */
  private priceRun(r: number): number {
    let n = 0;
    for (let k = r; k < this.rows.length; k += 1, n += 1) {
      const read = this.reads[k];
      if (read?.t !== 'line' || read.name !== null || read.coded) break;
    }
    return n;
  }

  /** Drops the pending names: they found no amount. */
  private flushNames(): void {
    this.dropNames(this.pendingNames);
    this.pendingNames = [];
  }

  /** Name rows that found no amount: inside the item list, rows that were not read. */
  private dropNames(names: readonly PendingName[]): void {
    for (const n of names) this.markUnread(n.row);
  }

  /** Marks row `r` as not read, when it is inside the item list or under it. */
  private markUnread(r: number): void {
    if (this.lines.length > 0) this.unread.push(...(this.rows[r]?.lines ?? []));
  }

  private lineRow(r: number, row: Row, read: LineRead): void {
    if (this.closed) this.markUnread(r);
    if (this.closed || this.lines.length >= SCAN_MAX_ITEMS * 2) return;
    const names = this.namesFor(r, read);
    // An amount alone above the first item is a summary figure, not a line.
    if (names.length === 0 && read.name === null && !read.coded && this.lines.length === 0) return;
    const last = this.lines[this.lines.length - 1];
    if (names.length === 0 && read.name === null && this.repeatsLast(r, last, read.line)) {
      // R3: the number row of the named line above, with the same amount (`HOTDOG 1.50` and
      // `82218 1x 1.50` under it).
      this.extendLast(
        { itemNumber: read.itemNumber, quantity: read.quantity, unitMinor: read.unit },
        r,
      );
      this.lastLine = { row: r, coded: read.coded };
      return;
    }
    let { quantity, unit } = read;
    const extraRows: number[] = names.map((n) => n.row);
    const above = this.pendingQuantity;
    this.pendingQuantity = null;
    if (above !== null && quantity === 1 && above.row === r - 1 && above.product === read.line) {
      // R3: `2 x 1.50` on the row above its item.
      quantity = above.quantity;
      unit = above.unit;
      extraRows.push(above.row);
    }
    const name = cleanName([...names.map((n) => n.name), read.name ?? ''].join(' '));
    this.addLine(r, row, extraRows, {
      name,
      itemNumber: read.itemNumber,
      quantity,
      unitMinor: unit,
      lineMinor: read.line,
      altLineMinor: read.alt,
      taxCode: read.code,
      corrected: read.corrected === true,
    });
    this.lastLine = { row: r, coded: read.coded };
  }

  private addLine(
    r: number,
    row: Row,
    extraRows: readonly number[],
    line: Pick<
      LayoutLine,
      'name' | 'itemNumber' | 'quantity' | 'unitMinor' | 'lineMinor' | 'altLineMinor' | 'taxCode'
    > & { corrected: boolean },
  ): void {
    const sourceLines: number[] = [];
    let confidence = row.confidence;
    for (const k of [...extraRows].sort((a, b) => a - b)) {
      const extra = this.rows[k] as Row;
      sourceLines.push(...extra.lines);
      confidence = lowerConfidence(confidence, extra.confidence);
    }
    sourceLines.push(...row.lines);
    const { corrected, ...fields } = line;
    const negative = line.lineMinor < 0;
    this.lines.push({
      ...fields,
      discountOf: negative && this.lastItem >= 0 ? this.lastItem : null,
      confidence,
      sourceLines,
      page: this.page,
      doubtful: false,
      place: this.placeOf(sourceLines),
      ...(corrected ? { corrected } : {}),
    });
    if (!negative) this.lastItem = this.lines.length - 1;
    this.lastLine = { row: r, coded: false };
    this.firstLineRow ??= r;
  }

  /** True when row `r` repeats the amount of the line just above it, a line with no number. */
  private repeatsLast(r: number, last: LayoutLine | undefined, line: number): boolean {
    return (
      last !== undefined &&
      this.lastLine.row === r - 1 &&
      last.itemNumber === null &&
      last.name !== '' &&
      last.lineMinor === line
    );
  }

  /** R3, R4: a quantity or weight form with no name. */
  private quantityRow(r: number, row: Row, read: QtyRead): void {
    if (this.closed) return;
    const unit = read.unit !== null && read.unit * read.quantity === read.line ? read.unit : null;
    const fields = { itemNumber: null, altLineMinor: null, taxCode: null };
    if (this.pendingNames.length > 0) {
      // The name row, then `2 x 3.50  7.00` under it.
      const names = this.namesFor(r, read);
      if (names.length > 0) {
        const name = cleanName(names.map((n) => n.name).join(' '));
        const extraRows = names.map((n) => n.row);
        const quantity = read.quantity;
        const lineMinor = read.line;
        this.addLine(r, row, extraRows, {
          ...fields,
          name,
          quantity,
          unitMinor: unit,
          lineMinor,
          corrected: read.corrected,
        });
        return;
      }
    }
    const last = this.lines[this.lines.length - 1];
    if (this.repeatsLast(r, last, read.line) && last !== undefined) {
      // The quantity or weight of the line above.
      const counted = read.unit !== null && last.quantity === 1;
      this.extendLast(counted ? { quantity: read.quantity, unitMinor: unit } : {}, r);
      this.lastLine = { ...this.lastLine, row: r };
      return;
    }
    if (!read.printed && read.unit !== null) {
      this.pendingQuantity = { quantity: read.quantity, unit, product: read.line, row: r };
    } else if (read.printed) {
      this.addLine(r, row, [], {
        ...fields,
        name: '',
        quantity: read.quantity,
        unitMinor: unit,
        lineMinor: read.line,
        corrected: read.corrected,
      });
    }
  }

  /**
   * A tip, a fee, or a discount. A discount printed with a minus right under an item is that
   * item's discount; the others count for the whole receipt.
   */
  private extraRow(r: number, row: Row, read: ExtraRead): void {
    this.flushNames();
    if (read.kind === 'discount' && read.negative && !this.closed && this.lines.length > 0) {
      this.addLine(r, row, [], {
        name: nameText(read.label),
        itemNumber: null,
        quantity: 1,
        unitMinor: null,
        lineMinor: -read.minor,
        altLineMinor: null,
        taxCode: read.code,
        corrected: false,
      });
      return;
    }
    if (read.kind !== 'discount') {
      this.hasEnd = true;
      this.closeAfterLines();
    }
    this.extras.push({ kind: read.kind, minor: read.minor, row: r, summary: read.summary });
    // The sum of the discounts is checked against the coupons like printed savings.
    if (read.summary) this.totals.savingsMinor = read.minor;
  }
}

/**
 * The tips, fees, and discounts of the receipt, added up. Only the rows above the chosen total
 * count: the rows under it are copies (a card slip), unless the total is above the first line (a
 * summary at the top of a digital receipt, D1). A printed sum of the discounts counts only when no
 * discount was read.
 */
function extraTotals(
  walker: LayoutWalker,
): Pick<LayoutTotals, 'tipMinor' | 'serviceMinor' | 'discountMinor'> {
  const total = walker.totals.totalMinor;
  const chosen = walker.totalRows.filter((t) => t.minor === total).pop()?.row ?? null;
  const firstLine = walker.firstLineRow ?? Number.POSITIVE_INFINITY;
  const cutoff = chosen === null || chosen < firstLine ? Number.POSITIVE_INFINITY : chosen;
  const counted = walker.extras.filter((e) => e.row < cutoff);
  const discounted =
    walker.lines.some((l) => l.lineMinor < 0) ||
    counted.some((e) => e.kind === 'discount' && !e.summary);
  const sum = (kind: ExtraKind): number | null => {
    const rows = counted.filter((e) => e.kind === kind && !(e.summary && discounted));
    return rows.length === 0
      ? null
      : Math.min(
          MAX_MINOR_AMOUNT,
          rows.reduce((n, e) => n + e.minor, 0),
        );
  };
  return { tipMinor: sum('tip'), serviceMinor: sum('service'), discountMinor: sum('discount') };
}

/**
 * B2: a row that prints a price before and after its discounts (`£49.00 £25.00`, the first struck
 * through), with the discount rows under it. When the discounts add up to the gap, the row's line
 * is the price before them and the discount rows take it down: both amounts are explained, so
 * neither is a second reading to choose from.
 */
function withWasPrices(lines: readonly LayoutLine[]): LayoutLine[] {
  const out = [...lines];
  out.forEach((line, i) => {
    const was = line.altLineMinor;
    if (was === null || line.lineMinor <= 0 || was <= line.lineMinor) return;
    let off = 0;
    for (let k = i + 1; k < out.length && (out[k] as LayoutLine).lineMinor < 0; k += 1) {
      off -= (out[k] as LayoutLine).lineMinor;
    }
    if (off === was - line.lineMinor) out[i] = { ...line, lineMinor: was, altLineMinor: null };
  });
  return out;
}

/** The joined box of OCR lines, normalised to the picture, or null. */
function joinedBox(
  indexes: readonly number[],
  source: readonly { box: OcrBox | null }[],
  size: { width: number; height: number },
): NormBox | null {
  let box: NormBox | null = null;
  for (const i of indexes) {
    const b = source[i]?.box ?? null;
    const norm = b === null ? null : normaliseBox(b, size.width, size.height);
    if (norm !== null) box = box === null ? norm : unionBox(box, norm);
  }
  return box;
}

/**
 * A total read with a gap inside its number (`45 4.75`): the joined reading is kept when the
 * printed parts confirm it, the total before tax plus the tax, or the gross of every group.
 */
function keepConfirmedSplits(totals: MutableTotals, walker: LayoutWalker): void {
  const confirmed = confirmedTotals(totals);
  const better = (split: number | null, read: number | null): split is number =>
    split !== null && confirmed.includes(split) && !confirmed.includes(read ?? -1);
  if (better(walker.totalSplit, totals.totalMinor)) totals.totalMinor = walker.totalSplit;
  if (better(walker.paymentSplit, totals.paymentMinor)) totals.paymentMinor = walker.paymentSplit;
}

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
    const box = size === null ? null : joinedBox(indexes, source, size);
    return box === null ? null : { page, box };
  };
  const walker = new LayoutWalker(rows, exponent, layout, page, placeOf).walk();
  const { groups } = walker;
  const lines = withWasPrices(walker.lines);
  let totals = walker.totals;
  // A "subtotal" equal to the total on a receipt with tax is a total with the tax in it (D4):
  // it is no total before tax.
  if (
    totals.totalExclMinor !== null &&
    totals.totalExclMinor === totals.totalMinor &&
    (totals.taxMinor ?? 0) > 0
  ) {
    totals.totalExclMinor = null;
  }
  totals = { ...totals, ...extraTotals(walker), taxGroups: groups };
  keepConfirmedSplits(totals, walker);
  return {
    lines,
    totals,
    hasEnd: walker.hasEnd,
    unread: walker.unread,
    currencies: walker.currencies,
    aspect: size === null ? null : size.height / size.width,
    totalsEnd: totalsEndOf(rows, source, walker.kinds, walker.totalRows, totals.totalMinor, size),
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
  let last = first.row;
  // A printed line the reader cut into pieces gives several rows on one height (`TOTAL NUMBER
  // ITEMS` and `R OF SOLD = 6`): it is in the block when one of its pieces is.
  while (last + 1 < rows.length) {
    const end = sameLineEnd(rows, source, last + 1);
    const pieces = kinds.slice(last + 1, end + 1);
    if (!pieces.some((kind) => TOTALS_BLOCK.has(kind))) break;
    last = end;
  }
  let bottom: number | null = null;
  for (let r = first.row; r <= last; r += 1) {
    const box = joinedBox(rows[r]?.lines ?? [], source, size);
    if (box !== null) bottom = bottom === null ? box.y1 : Math.max(bottom, box.y1);
  }
  return bottom;
}

/** The last row from `from` on that is printed on the same height as row `from` (OCR pieces). */
function sameLineEnd(
  rows: readonly Row[],
  source: readonly { box: OcrBox | null }[],
  from: number,
): number {
  const top = rowSpan(rows[from], source);
  let end = from;
  while (top !== null && end + 1 < rows.length) {
    const next = rowSpan(rows[end + 1], source);
    if (next === null || !sameHeight(top, next)) break;
    end += 1;
  }
  return end;
}
