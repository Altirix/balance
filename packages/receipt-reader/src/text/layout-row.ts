import { at } from '@balance/core';
import { MAX_MINOR_AMOUNT } from '@balance/schema';
import { analyzeRow, type RowShape } from './analyze';
import { isRateWord, joinSplitDecimals, parseAmountWord, type TextAmount } from './amount';
import { cleanName } from './clean';
import { hasPhrase, matchKeyword, type Lexicon, type RowContext, type RowKeyword } from './locale';
import type { LayoutTaxGroup } from './layout-types';
import {
  digitCount,
  foldWords,
  isDigit,
  isLower,
  isPunctuation,
  isUpper,
  letterCount,
  letterWords,
  splitWords,
} from './words';

/*
 * One row of a receipt read on its own (04 Algorithms 3.10). Many shop receipts print each line
 * as a name row, then a coded row: item number, quantity, unit price, line amount, tax code.
 *
 *   PITD MEDJOOL DATE
 *   539496   1x   8.99      8.99 Z
 *   IRC ORGANIC PITTED
 *   699135   1x   4.50      4.50-Z      <- a coupon: trailing minus, linked to the item above
 *
 * The coded reading comes first. Rows without an item number are read again by the plain row
 * rules (analyze.ts), which add quantity forms, wrapped names and amounts with OCR letters.
 */

/** OCR reads a Z tax code as 7 or 2. */
const CODE_CONFUSABLE: Readonly<Record<string, string>> = { '7': 'Z', '2': 'Z' };
/** Letters OCR reads for a digit inside an item number. */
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
/** A longer number is never kept as an item number: it may be a card number. */
const MAX_ITEM_NUMBER_DIGITS = 8;
const ITEM_NUMBER_REACH = 3;
const UNIT_REACH = 4;
const TAIL_WORDS = 5;
/** Shorter letters left of an item number are OCR noise from the table or a finger. */
const MIN_SAME_ROW_NAME_LETTERS = 6;
const MIN_NUMBERED_NAME_LETTERS = 4;
const TAX_ROW_SLACK = 2;
const WEIGHT_UNITS = ['kg', 'lb', 'g'];

export type ExtraKind = 'tip' | 'service' | 'discount';
export type KeywordHead = 'total' | 'excl' | 'tax' | 'payment' | ExtraKind;

export type LayoutRow =
  | { readonly t: 'skip' | 'block' | 'marker' | 'colhead' | 'suggest' | 'taxhead' }
  | { readonly t: 'name'; readonly name: string; readonly noise: boolean; readonly more: boolean }
  | {
      readonly t: 'qty';
      readonly quantity: number;
      readonly unit: number | null;
      readonly line: number;
      readonly printed: boolean;
      readonly corrected: boolean;
    }
  | LineRead
  /** A keyword whose amount is on the next row. */
  | { readonly t: 'kwhead'; readonly kw: KeywordHead }
  | {
      readonly t: 'extra';
      readonly kind: ExtraKind;
      readonly minor: number;
      /** A printed sum of the discounts above: counts only when no discount was read. */
      readonly summary: boolean;
      /** Printed with a minus: under an item, a discount of that item. */
      readonly negative: boolean;
      readonly code: string | null;
      readonly label: string;
    }
  | { readonly t: 'taxrow'; readonly group: LayoutTaxGroup }
  /** D11: `split` is the amount with a short number before it joined (`45 4.75` as 454.75). */
  | { readonly t: 'total' | 'payment'; readonly minor: number; readonly split: number | null }
  | { readonly t: 'excl'; readonly minor: number }
  | { readonly t: 'tax'; readonly minor: number; readonly included?: boolean }
  | { readonly t: 'count'; readonly count: number | null }
  /** B1: what the account owes before or after the bill; a credit is negative. */
  | { readonly t: 'balance'; readonly which: 'open' | 'close'; readonly minor: number }
  | { readonly t: 'savings'; readonly minor: number; readonly coupons: number | null };

const price = (word: string, cx: RowContext): PriceWord | null =>
  readPriceWord(word, cx.exponent, cx.lex.marks);

export interface LineRead {
  readonly t: 'line';
  /** Null when the name is on the row above. */
  readonly name: string | null;
  readonly itemNumber: string | null;
  readonly quantity: number;
  readonly unit: number | null;
  readonly line: number;
  readonly alt: number | null;
  readonly code: string | null;
  /** The item number form (number, quantity, prices, code). */
  readonly coded: boolean;
  readonly corrected?: boolean;
}

const lineRead = (line: number, fields: Partial<LineRead> = {}): LineRead => ({
  t: 'line',
  name: null,
  itemNumber: null,
  quantity: 1,
  unit: null,
  line,
  alt: null,
  code: null,
  coded: false,
  ...fields,
});

interface PriceWord {
  readonly minor: number;
  readonly negative: boolean;
  readonly code: string | null;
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
  const digitLike = exponent === 0 && 'BOSI'.includes(last ?? '');
  if (s.length >= 3 && isUpper(last) && !digitLike && (isDigit(before) || before === '-')) {
    code = last ?? null;
    s = s.slice(0, -1);
  }
  const plain = readSigned(s, exponent, marks);
  if (plain !== null) return { ...plain, code };
  // A code read as a digit and glued on: `4.50-7`, `5.99.7`, `6.897`. The amount has exactly
  // `exponent` decimals, so one more digit after them is no part of it.
  if (code !== null || s.length < 4) return null;
  const tail = s[s.length - 1] ?? '';
  const letter = CODE_CONFUSABLE[tail] ?? (isDigit(tail) && exponent > 0 ? tail : undefined);
  const read =
    letter === undefined ? null : readSigned(s.slice(0, -1).replace(/[.,]$/, ''), exponent, marks);
  return read === null ? null : { ...read, code: letter ?? null };
}

function readSigned(s: string, exponent: number, marks: readonly string[]): PriceWord | null {
  const negative = s.endsWith('-');
  const t = negative ? s.slice(0, -1) : s;
  // Only digits, separators, a sign, and a currency mark: never a word with letters in it.
  if (t === '' || letterCount(t.replace(/[OolISB]/g, '')) > 1) return null;
  const read = parseAmountWord(t, exponent, marks);
  if (read === null) return null;
  if (read.minor === 0) return { minor: 0, negative, code: null };
  // Prices need the decimal places: `329540` is an item number, not an amount.
  if (exponent > 0 && !/[.,]/.test(t)) return null;
  return {
    minor: Math.abs(read.minor),
    negative: negative || read.minor < 0,
    code: null,
    ...(read.corrected ? { corrected: true } : {}),
  };
}

/** A single character that stands for a tax code letter after an amount. */
function codeWord(word: string): string | null {
  // `fA`, `LZ`: a speck of noise glued before the letter.
  if (word.length === 2 && isUpper(word[1]) && !isDigit(word[0])) return word[1] ?? null;
  if (word.length !== 1) return null;
  if (isUpper(word) || isLower(word)) return word.toUpperCase();
  // A digit stays as read: the checks map it to a code of the tax table that looks like it.
  return CODE_CONFUSABLE[word] ?? (isDigit(word) ? word : null);
}

/** A count of 1 to 99 (`1`, `I`, `T`, `l` read for 1). */
function countWord(text: string): number | null {
  if (!/^[\dIl|iT]{1,2}$/.test(text)) return null;
  const n = Number(text.replace(/[Il|iT]/g, '1'));
  return n >= 1 && n <= 99 ? n : null;
}

/** A quantity word: `1x`, `Ix`, `2X`, or a count followed by an `x` word. OCR reads x as `%`. */
function quantityAt(words: readonly string[], index: number): number | null {
  const isX = (text: string): boolean => /^[xX×%]$/.test(text);
  const w = words[index] ?? '';
  const glued = w.length >= 2 && isX(w[w.length - 1] ?? '') ? countWord(w.slice(0, -1)) : null;
  return glued ?? (isX(words[index + 1] ?? '') ? countWord(w) : null);
}

/** An item number word: mostly digits, 3 to 8 of them. Returns the digits. */
function itemNumberWord(word: string): string | null {
  if (word.length < 3 || word.length > MAX_ITEM_NUMBER_DIGITS + 1) return null;
  const chars = [...word].map((ch) => (isDigit(ch) ? ch : NUMBER_CONFUSABLE[ch]));
  if (chars.some((ch) => ch === undefined)) return null;
  const digits = chars.join('');
  const real = digitCount(word);
  return real * 4 < digits.length * 3 || digits.length > MAX_ITEM_NUMBER_DIGITS ? null : digits;
}

/** A masked card number (`XXXXXXXX0990`, `**** 1234`): a run of masks, then digits. */
function masked(text: string): boolean {
  let n = 0;
  for (const ch of text) {
    if ('Xx*#'.includes(ch)) n += 1;
    else if (ch === ' ' && n > 0) continue;
    else if (n >= 4 && isDigit(ch)) return true;
    else n = 0;
  }
  return false;
}

/** Name text of a name row: junk words at the edges dropped, cleaned. Empty when unsafe. */
export function nameText(text: string): string {
  const longestRun = Math.max(
    0,
    ...(text.replace(/ /g, '').match(/\d+/g) ?? []).map((r) => r.length),
  );
  if (longestRun > 8 || digitCount(text) > 8 || masked(text)) return '';
  const words = text.split(' ').filter((w) => w !== '');
  const upper = text.replace(/[^A-Z]/g, '').length;
  const lower = text.replace(/[^a-z]/g, '').length;
  // In an upper case name, a word with lower case letters at an edge is OCR noise from the table
  // or a hand around the paper ("Ee CHICKEN THIGHS Foo").
  const capitals = upper >= 3 * lower && upper >= 3;
  const junk = (w: string): boolean => isPunctuation(w) || (capitals && /[a-z]/.test(w));
  let from = 0;
  let to = words.length;
  while (from < to && junk(words[from] ?? '')) from += 1;
  while (to > from && junk(words[to - 1] ?? '')) to -= 1;
  return cleanName(words.slice(from, to).join(' '));
}

/** A percent word (`20.00%`, `0%`, `O%` with the letter O for 0) as basis points. */
function percentWord(word: string): number | null {
  const at = word.indexOf('%');
  const num = word.slice(0, at).replace(',', '.').replace(/[Oo]/g, '0');
  const m = at > 0 ? /^(\d{1,3})(?:\.(\d{0,3}))?$/.exec(num) : null;
  if (m === null) return null;
  const bp = Number(m[1]) * 100 + Number(`${m[2] ?? ''}00`.slice(0, 2));
  return bp <= 10_000 ? bp : null;
}

const numberish = (word: string): boolean => /^[\d.,]+$/.test(word);

/** D7: a weight row with no line amount of its own (`0.438 kg @ £15.99/kg`) is no line. */
function weightRow(words: readonly string[]): boolean {
  const lower = words.map((w) => w.toLowerCase());
  const hasAt = lower.some((w) => w === '@' || WEIGHT_UNITS.some((u) => w.endsWith(`/${u}`)));
  const weight = lower.some((w, i) =>
    WEIGHT_UNITS.some(
      (u) =>
        (w.length > u.length && w.endsWith(u) && numberish(w.slice(0, -u.length))) ||
        (w === u && numberish(lower[i - 1] ?? '')),
    ),
  );
  return weight && hasAt;
}

/** Tax on a net amount at a rate (basis points) fits a printed tax under both usual roundings. */
function taxFits(tax: number, net: number, bp: number): boolean {
  const exact = (net * bp) / 10_000;
  return [Math.floor(exact), Math.round(exact)].some((v) => Math.abs(v - tax) <= TAX_ROW_SLACK);
}

type GroupAmounts = { net: number; tax: number | null; gross: number | null };

/** R8: the forms of the amounts of a tax table row, tried in order. */
const TAX_ROW_FORMS: readonly ((
  amounts: readonly number[],
  rate: number,
) => GroupAmounts | null)[] = [
  // Three amounts: one is the sum of the other two.
  (amounts) => {
    if (amounts.length < 3) return null;
    const [a = 0, b = 0, c = 0] = amounts.slice(-3);
    if (a + b === c) return { net: a, tax: b, gross: c };
    if (a + c === b) return { net: a, tax: c, gross: b };
    return b + c === a ? { net: b, tax: c, gross: a } : null;
  },
  // Two amounts: the tax is the rate of the net, in either order, or of the gross.
  (amounts, rate) => {
    if (amounts.length < 2) return null;
    const [a = 0, b = 0] = amounts.slice(-2);
    if (rate === 0) return b === 0 ? { net: a, tax: 0, gross: a } : null;
    if (taxFits(b, a, rate)) return { net: a, tax: b, gross: a + b };
    if (taxFits(b, a - b, rate)) return { net: a - b, tax: b, gross: a };
    return taxFits(a, b, rate) ? { net: b, tax: a, gross: a + b } : null;
  },
  // One amount: the net of a short row (the tax column was not read).
  (amounts, rate) => {
    if (amounts.length !== 1) return null;
    const a = at(amounts, 0);
    return rate === 0 ? { net: a, tax: 0, gross: a } : { net: a, tax: null, gross: null };
  },
];

/** R8: a tax table row: a code, a rate (maybe after one junk word), and amounts after it. */
function taxRow(printed: readonly string[], cx: RowContext): LayoutTaxGroup | null {
  // A rate printed with a space before its sign (`20 %`) is one word.
  const words: string[] = [];
  for (const w of printed) {
    const last = words[words.length - 1];
    if (w === '%' && last !== undefined && numberish(last)) words[words.length - 1] = `${last}%`;
    else words.push(w);
  }
  const rateAt = words.findIndex((w) => percentWord(w) !== null);
  if (rateAt < 1 || rateAt > 2) return null;
  const rate = percentWord(at(words, rateAt)) ?? 0;
  const amounts = words
    .slice(rateAt + 1)
    .map((w) => price(w, cx))
    .flatMap((p) => (p !== null && !p.negative ? [p.minor] : []));
  // "20% off 2.00" is no tax row, nor "1% 16.49 16.49 A" (an OCR "1x"): it starts with its code.
  const code = words
    .slice(Math.max(0, rateAt - 2), rateAt)
    .reverse()
    .map((w) => (w.length === 1 ? codeWord(w) : null))
    .find((c) => c !== null);
  if (amounts.length === 0 || code === undefined || code === null) return null;
  const read = TAX_ROW_FORMS.reduce<GroupAmounts | null>(
    (found, form) => found ?? form(amounts, rate),
    null,
  );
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
  const found = [...words]
    .reverse()
    .map((w) => w.replace(/^[=:#]+|[=:.]+$/g, ''))
    .find((w) => /^\d{1,4}$/.test(w));
  return found === undefined ? null : Number(found);
}

/** The savings row: the amount saved and the coupon count printed with it (`11 Coupon(s)`). */
function readSavings(words: readonly string[], cx: RowContext): LayoutRow {
  let amount: number | null = null;
  let coupons: number | null = null;
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i] ?? '';
    const p: PriceWord | null = amount === null ? price(w, cx) : null;
    if (p !== null) amount = p.minor;
    else if (i > 0 && hasPhrase(foldWords(w), cx.lex.coupons)) {
      coupons = countIn(words.slice(0, i)) ?? coupons;
    }
  }
  return amount === null ? { t: 'skip' } : { t: 'savings', minor: amount, coupons };
}

interface RowTail {
  readonly price: PriceWord;
  /** Index of the amount word, or of the `-` before it. */
  readonly start: number;
  readonly code: string | null;
  readonly negative: boolean;
}

/**
 * The line amount at the end of a row, then maybe a code, then maybe junk from the table around
 * the paper (`8.99 7 EEE`): the rightmost price word among the last words.
 */
function rowTail(words: readonly string[], cx: RowContext): RowTail | null {
  for (let k = words.length - 1; k >= 0 && k >= words.length - TAIL_WORDS; k -= 1) {
    const w = words[k] ?? '';
    const read = price(w, cx);
    if (read !== null) {
      const after =
        read.code === null ? codeAfter(words, k + 1) : { code: read.code, negative: false };
      const minusBefore = words[k - 1] === '-';
      return {
        price: read,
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
  const minus = words[from] === '-';
  const w = words[minus ? from + 1 : from] ?? '';
  if (w.length === 2 && w[0] === '-') {
    const c = codeWord(w.slice(1));
    return { code: c, negative: c !== null || minus };
  }
  return { code: codeWord(w), negative: minus };
}

/** The keyword heads, as a keyword with no amount or with the amount on its row. */
const HEADS: Partial<Record<RowKeyword, KeywordHead>> = {
  payment: 'payment',
  tip: 'tip',
  service: 'service',
  discount: 'discount',
  total: 'total',
  subtotal: 'excl',
  tax: 'tax',
};

/** `TOTAL EXC VAT`, `VAT EXCL`: the total before tax, never the total or the tax. */
function headOf(kw: RowKeyword, folded: readonly string[], lex: Lexicon): KeywordHead | undefined {
  const head = HEADS[kw];
  return (head === 'total' || head === 'tax') && folded.some((w) => lex.exclWords.has(w))
    ? 'excl'
    : head;
}

/** No amount: a heading, a marker, a name, or a keyword without its amount. */
function readNoAmount(
  text: string,
  words: readonly string[],
  folded: readonly string[],
  cx: RowContext,
): LayoutRow {
  const { lex } = cx;
  if (hasPhrase(folded, lex.markers) || /[*#=]( *[*#=]){2}/.test(text)) return { t: 'marker' };
  const header = folded.filter((w) => lex.taxTableHeader.has(w)).length;
  if (header >= 2 && folded.some((w) => lex.taxWords.has(w)) && words.length <= 8)
    return { t: 'taxhead' };
  // An item number, a quantity and a unit price with an unreadable amount (`6AT`): the line is
  // their product. A coupon prints a positive unit price, so the negative is the other reading.
  const form = codedLabel(words, cx);
  const product = form.unit === null ? 0 : form.unit * form.quantity;
  if (form.quantitySeen && product > 0 && product <= MAX_MINOR_AMOUNT) {
    const { itemNumber, quantity, unit } = form;
    return lineRead(product, { itemNumber, quantity, unit, alt: -product, coded: true });
  }
  if (letterCount(text) < 3) return { t: 'skip' };
  const kw = matchKeyword(folded, lex);
  if (kw === 'suggest') return { t: 'suggest' };
  if (kw === 'note' || kw === 'balance_open' || kw === 'balance_close') return { t: 'skip' };
  const head = kw === null ? undefined : headOf(kw, folded, lex);
  if (head !== undefined) return { t: 'kwhead', kw: head };
  const name = nameText(text);
  return name === '' ? { t: 'skip' } : { t: 'name', name, noise: false, more: false };
}

/** Keyword rows with an amount (R5, B1). Null for other rows. */
function readKeywordRow(
  words: readonly string[],
  tail: RowTail,
  labelText: string,
  folded: readonly string[],
  cx: RowContext,
): LayoutRow | null {
  const { lex } = cx;
  const kw = folded.length > 0 ? matchKeyword(folded, lex) : null;
  if (kw === null || letterCount(labelText) < 2) return null;
  const minor = tail.price.minor;
  const negative = tail.price.negative || tail.negative;
  if (kw === 'suggest') return { t: 'suggest' };
  if (kw === 'info' || kw === 'noise' || kw === 'note') return { t: 'skip' };
  if (kw === 'balance_open' || kw === 'balance_close') {
    // `Credit £24.88` or `£24.88 CR`, anywhere on the row.
    const credit = letterWords(words.join(' ')).some((w) => w === 'credit' || w === 'cr');
    const owed = negative || (kw === 'balance_close' && credit) ? -minor : minor;
    return { t: 'balance', which: kw === 'balance_open' ? 'open' : 'close', minor: owed };
  }
  const summary = kw === 'discount_summary';
  const head = summary ? 'discount' : headOf(kw, folded, lex);
  const split = (): number | null => splitTotal(words, tail.start, cx);
  switch (head) {
    case 'payment':
    case 'total':
      return { t: head, minor, split: split() };
    case 'excl':
      return { t: 'excl', minor };
    case 'tax':
      return { t: 'tax', minor, included: letterWords(labelText).some((w) => lex.included.has(w)) };
    case undefined:
      return null;
    default:
      return {
        t: 'extra',
        kind: head,
        minor,
        summary,
        negative,
        code: tail.code,
        label: labelText,
      };
  }
}

/** The item number form: [item number] [quantity] [unit price] amount [code]. */
function readLineRow(
  label: readonly string[],
  lineMinor: number,
  code: string | null,
  cx: RowContext,
): LayoutRow {
  const form = codedLabel(label, cx, lineMinor);
  const { itemNumber, unit } = form;
  // A discount row prints a percent, never a count (`DISCOUNT 50% -2.90`).
  const quantity = lineMinor < 0 ? 1 : form.quantity;
  const nameLetters = letterCount(form.before.join(''));
  const product = unit === null ? null : unit * quantity;
  const alt =
    product === null || Math.abs(product) > MAX_MINOR_AMOUNT || product === Math.abs(lineMinor)
      ? null
      : lineMinor < 0
        ? -product
        : product;
  const coded = itemNumber !== null || form.quantitySeen || unit !== null;
  if (coded && nameLetters < MIN_SAME_ROW_NAME_LETTERS) {
    return lineRead(lineMinor, { itemNumber, quantity, unit, alt, code, coded: true });
  }
  // Only an amount: a line whose name is on the row above.
  if (!coded && nameLetters < 2) return lineRead(lineMinor, { code });
  const name = nameText(form.before.join(' '));
  if (name === '') return { t: 'skip' };
  return lineRead(lineMinor, {
    name,
    itemNumber,
    quantity,
    unit: alt === null ? unit : null,
    alt,
    code,
    coded,
  });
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

/** Reads one row on its own. The walker tells a tax table row from the rows around it. */
export function readLayoutRow(text: string, cx: RowContext): LayoutRow {
  const read = readRowWords(text, cx);
  const coded = read.t === 'line' && read.itemNumber !== null && read.name !== null;
  return !coded && PLAIN_READS.has(read.t)
    ? withPlainForms(read, analyzeRow(text, cx), text)
    : read;
}

/** The currency printed with the amount of a row (`EUR 10.00`, `£1.45`), or null. */
export function printedCurrency(text: string, cx: RowContext): string | null {
  const shape = analyzeRow(text, cx);
  return shape.t === 'item' || shape.t === 'price' || shape.t === 'kw'
    ? (shape.amount?.code ?? null)
    : null;
}

/** A keyword and its signed amount as one row, or null when the amount does not fit it. */
export function keywordAmount(kw: KeywordHead, signed: number): LayoutRow | null {
  if (kw === 'tip' || kw === 'service' || kw === 'discount') {
    return {
      t: 'extra',
      kind: kw,
      minor: Math.abs(signed),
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
    case 'name': {
      // A number in front of address words is no line amount (`12 Example Road`).
      const address = read.t === 'line' && !read.coded && read.name === null && shape.noise;
      if (read.t !== 'name' && !address) return read;
      const name = read.t === 'name' ? read.name : shape.name;
      return { t: 'name', name, noise: shape.noise, more: shape.modifier || shape.lowerStart };
    }
    case 'qty':
    case 'weight':
      return plainQuantity(read, shape);
    case 'item':
      return plainItem(read, shape, text);
    case 'kw':
      return plainKeyword(read, shape.amount);
    case 'price':
      return read.t === 'name' || read.t === 'skip'
        ? lineRead(shape.amount.minor, { corrected: shape.amount.corrected })
        : read;
    default:
      return read;
  }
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
  const qty = shape.t === 'qty';
  return {
    t: 'qty',
    quantity: qty ? shape.quantity : 1,
    unit: qty ? shape.unit : null,
    line: shape.amount.minor,
    printed: shape.printed,
    corrected: shape.amount.corrected,
  };
}

/** A keyword whose amount the coded reading could not read (`Total 1O.00`, `TOTAL 2474B`). */
function plainKeyword(read: LayoutRow, amount: TextAmount | null): LayoutRow {
  if (amount === null) return read;
  if (read.t === 'kwhead') return keywordAmount(read.kw, amount.minor) ?? read;
  const amounts =
    read.t === 'total' || read.t === 'excl' || read.t === 'tax' || read.t === 'payment';
  return amounts && amount.corrected && amount.minor > 0 ? { ...read, minor: amount.minor } : read;
}

/**
 * An item of the plain row rules. On a line the coded reading also read, only a quantity form
 * changes it (`2 x Cappuccino`, `Gyoza x2`): the plain name is then a part of the coded one.
 */
function plainItem(
  read: LayoutRow,
  shape: Extract<RowShape, { t: 'item' }>,
  text: string,
): LayoutRow {
  const { name, quantity, unit, amount } = shape;
  if (read.t !== 'line') {
    return name === ''
      ? read
      : lineRead(amount.minor, { corrected: amount.corrected, name, quantity, unit });
  }
  // A name after an item number (`0123456 MILK 1L 1.19`), long enough not to be OCR noise.
  const named = read.name === null && letterCount(name) >= MIN_NUMBERED_NAME_LETTERS;
  const inName = read.name !== null && read.name.includes(name);
  const counted = inName && (read.name !== name || quantity !== 1 || unit !== null);
  // The amount read is the line, or the unit price of a row with no line (`Latte 2 @ 3.50`).
  const line = Math.abs(read.line);
  const same = line === Math.abs(amount.minor) || line === unit;
  // An OCR letter inside the amount, which the coded reading took for a code or cut it at
  // (`1096B` for 10968, `1,05l .02`).
  if (!same && amount.corrected && read.itemNumber === null && (named || inName)) {
    return {
      ...read,
      name,
      quantity,
      unit,
      line: amount.minor,
      alt: null,
      code: null,
      corrected: true,
    };
  }
  // A tax code says shop receipt: a bare number before its name is a pack size (`10 Toast Waffles`).
  const bareCount = unit === null && !/\d\s*[x×@]|[x×@]\s*\d/i.test(text);
  if ((read.code !== null && bareCount) || !(named || counted) || !same) return read;
  // The `x` of `3.50 x 2` is no tax code.
  const code = quantity !== 1 && read.code === 'X' ? null : read.code;
  return {
    ...read,
    name,
    quantity,
    unit,
    line: Math.sign(read.line) * Math.abs(amount.minor),
    alt: null,
    code,
  };
}

/** OCR glues a keyword to the next one when it misses the space or reads `(` as a letter. */
function unglue(folded: readonly string[], lex: Lexicon): string[] {
  return folded.flatMap((w) => {
    for (const head of ['total', 'subtotal']) {
      if (!w.startsWith(head) || w.length <= head.length + 2) continue;
      for (const rest of [w.slice(head.length), w.slice(head.length + 1)]) {
        if (lex.exclWords.has(rest) || rest === 'incl' || rest === 'inc') return [head, rest];
      }
    }
    return [w];
  });
}

/** The coded reading of one row. */
function readRowWords(text: string, cx: RowContext): LayoutRow {
  if (text.trim() === '') return { t: 'skip' };
  const { exponent, lex } = cx;
  const words = joinSplitDecimals(splitWords(text), exponent);
  const folded = foldWords(text);
  if (hasPhrase(folded, lex.paymentBlock) || masked(text)) return { t: 'block' };
  if (weightRow(words) && price(words[words.length - 1] ?? '', cx) === null) {
    return { t: 'skip' };
  }
  // Count and savings rows first: their numbers are no item amounts. An unread count still marks
  // the row, so the totals block reaches past it.
  const tail = rowTail(words, cx);
  const negative = tail !== null && (tail.price.negative || tail.negative);
  if (hasPhrase(folded, lex.itemCount)) return { t: 'count', count: countIn(words) };
  // A saving printed with a minus is the discount of the item above (`MULTIBUY SAVING -0.50`).
  const summary = matchKeyword(folded, lex) === 'discount_summary';
  if (hasPhrase(folded, lex.savings) && !negative && !summary) return readSavings(words, cx);
  const group = taxRow(words, cx);
  if (group !== null) return { t: 'taxrow', group };
  if (tail === null) return readNoAmount(text, words, folded, cx);
  // D4: a VAT rate column right before the line amount is no count (`3 £1.20 20% £3.60`).
  const end =
    tail.start > 0 && isRateWord(words[tail.start - 1] ?? '') ? tail.start - 1 : tail.start;
  const label = words.slice(0, end);
  const labelText = label.join(' ');
  const keywordRow = readKeywordRow(words, tail, labelText, unglue(foldWords(labelText), lex), cx);
  if (keywordRow !== null) return keywordRow;
  const line = readLineRow(label, negative ? -tail.price.minor : tail.price.minor, tail.code, cx);
  return line.t === 'line' && tail.price.corrected === true ? { ...line, corrected: true } : line;
}

/** D11: the amount at `start` with the short number before it joined in front (`45 4.75`). */
function splitTotal(words: readonly string[], start: number, cx: RowContext): number | null {
  const head = words[start - 1] ?? '';
  const tail = words[start] ?? '';
  if (!/^\d{1,3}$/.test(head) || !isDigit(tail[0])) return null;
  const joined = price(head + tail, cx);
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
const trimWord = (word: string): string =>
  word.replace(/^[[\]|(){}\\/:;,.'"`~]+/, '').replace(/[[\]|(){}\\/:;,'"`~]+$/, '');

/**
 * The item number among the first words. D9: a short number (up to 3 digits) that ends a name
 * right before the amount is part of the name (`Tomatoes 400`); a longer one is a product code.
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
    if (q !== null) return { quantity: q, seen: true, at: i };
    // A lone `x` after the item number: the count was lost, it is one.
    if (numberAt >= 0 && (words[i] === 'x' || words[i] === 'X'))
      return { quantity: 1, seen: true, at: i };
  }
  return { quantity: 1, seen: false, at: -1 };
}

/** The unit price: the last plain price word from `from` on, among the last words. */
function unitIn(
  words: readonly string[],
  from: number,
  cx: RowContext,
): { unit: number | null; at: number } {
  for (let i = words.length - 1; i >= from && i >= words.length - UNIT_REACH; i -= 1) {
    const p = price(words[i] ?? '', cx);
    if (p !== null && !p.negative && p.code === null) return { unit: p.minor, at: i };
  }
  return { unit: null, at: -1 };
}

const bareCount = (word: string): number | null =>
  /^\d{1,2}$/.test(word) && Number(word) >= 1 ? Number(word) : null;

/**
 * D12: an invoice table row, `Home Broadband 1 £20.83 £4.17 £25.00`: two or more prices before the
 * line amount, maybe a bare count before them.
 */
function priceColumns(words: readonly string[], lastAt: number, line: number, cx: RowContext) {
  const prices: number[] = [];
  let start = lastAt;
  for (; start >= 0; start -= 1) {
    const p = price(words[start] ?? '', cx);
    if (p === null || p.negative || p.code !== null) break;
    prices.push(p.minor);
  }
  if (prices.length < 2) return null;
  const count = bareCount(words[start] ?? '');
  const nameEnd = count === null ? start + 1 : start;
  if (letterCount(words.slice(0, nameEnd).join('')) < 2) return null;
  const quantity = count ?? 1;
  const unit = prices.find((p) => p * quantity === Math.abs(line)) ?? null;
  return { quantity, quantitySeen: count !== null, unit, nameEnd };
}

/** Reads `[item number] [quantity] [unit price]` in the label of a row, with OCR noise between. */
function codedLabel(
  label: readonly string[],
  cx: RowContext,
  line: number | null = null,
): CodedLabel {
  const words = label.map(trimWord);
  const { at: numberAt, itemNumber } = itemNumberIn(words);
  const q = quantityIn(words, numberAt);
  const { unit, at: unitAt } = unitIn(words, Math.max(numberAt, q.at) + 1, cx);
  if (line !== null && unit !== null) {
    // D4: a bare count right before the unit price that gives the line (`Bananas 2 0.50 1.00`)
    // wins over a count read earlier in the name (`Screws 4x40 2 3.45 6.90`).
    const count = bareCount(words[unitAt - 1] ?? '');
    const unread = !q.seen || q.quantity * unit !== Math.abs(line);
    if (unread && unitAt > numberAt + 1 && count !== null && count * unit === Math.abs(line)) {
      const before = label.slice(0, numberAt >= 0 ? numberAt : unitAt - 1);
      return { itemNumber, quantity: count, quantitySeen: true, unit, before };
    }
    const columns = numberAt < 0 && !q.seen ? priceColumns(words, unitAt, line, cx) : null;
    if (columns !== null)
      return { itemNumber, ...columns, before: label.slice(0, columns.nameEnd) };
  }
  const nameEnd = [numberAt, q.at, unit === null ? -1 : unitAt].find((i) => i >= 0) ?? words.length;
  return {
    itemNumber,
    quantity: q.quantity,
    quantitySeen: q.seen,
    unit,
    before: label.slice(0, nameEnd),
  };
}
