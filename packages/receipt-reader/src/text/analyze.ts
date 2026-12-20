import { divRound } from '@balance/core';
import { MAX_MINOR_AMOUNT } from '@balance/schema';
import {
  isRateWord,
  parseAmountWord,
  quantityWord,
  trailingAmount,
  weightWord,
  type TextAmount,
} from './amount';
import { cleanName } from './clean';
import { matchKeyword, type Lexicon, type RowContext, type RowKeyword } from './locale';
import {
  OPERATORS,
  digitCount,
  foldWords,
  isLower,
  isPunctuation,
  letterCount,
  letterWords,
  splitWords,
} from './words';

/*
 * What one row says on its own (04 Algorithms 3.10, R1 to R8): the plain row rules. The layout
 * reader (layout.ts) uses them for rows without an item number and puts the rows in order.
 */

export type RowShape =
  | { readonly t: 'blank' }
  | { readonly t: 'sep' } // no letters and no amount: `-----`
  | { readonly t: 'colhead' }
  | {
      readonly t: 'kw';
      readonly kw: RowKeyword;
      readonly amount: TextAmount | null;
      readonly included: boolean;
    }
  | { readonly t: 'pct' } // R6: only a percent and an amount, a suggested tip `18% 5.40`
  | {
      readonly t: 'item';
      readonly name: string;
      readonly quantity: number;
      readonly unit: number | null;
      readonly amount: TextAmount;
    }
  | {
      readonly t: 'qty';
      readonly quantity: number;
      readonly unit: number;
      readonly amount: TextAmount; // the line total printed on the row, or the product
      readonly printed: boolean;
    }
  | { readonly t: 'weight'; readonly amount: TextAmount; readonly printed: boolean }
  | { readonly t: 'price'; readonly amount: TextAmount }
  | {
      readonly t: 'name';
      readonly name: string;
      readonly noise: boolean;
      readonly modifier: boolean;
      readonly lowerStart: boolean;
    };

const countIn = (words: readonly string[], set: ReadonlySet<string>): number =>
  words.filter((w) => set.has(w)).length;

function isColumnHeader(words: readonly string[], lex: Lexicon): boolean {
  if (words.length < 2 || words.length > 6) return false;
  // "Total amount" alone is a total without its amount, not a header.
  return (
    countIn(words, lex.columnHeader) === words.length &&
    words.some((w) => w !== 'total' && w !== 'amount')
  );
}

/** R7: header and footer text (address, phone, date, time, card digits, web address). */
const isNoise = (text: string, words: readonly string[], lex: Lexicon): boolean =>
  countIn(words, lex.noise) > 0 ||
  digitCount(text) >= 6 ||
  /[Xx*]{4}|\d[:/]\d/.test(text) ||
  text
    .split('@')
    .slice(0, -1)
    .some((part) => letterCount(part.slice(-1)) > 0);

const TRIM_END = '.:*_=~-#|';
const TRIM_START = `${TRIM_END}>+`;

/** Item name from the label words: no product code in front, no leader dots or flags around. */
function itemName(words: readonly string[]): string {
  let from = /^\d{5,}$/.test(words[0] ?? '') ? 1 : 0;
  let to = words.length;
  while (from < to && isPunctuation(words[from] ?? '')) from += 1;
  while (to > from && isPunctuation(words[to - 1] ?? '')) to -= 1;
  const text = words.slice(from, to).join(' ');
  let a = 0;
  let b = text.length;
  while (a < b && TRIM_START.includes(text[a] ?? '@')) a += 1;
  while (b > a && TRIM_END.includes(text[b - 1] ?? '@')) b -= 1;
  return cleanName(text.slice(a, b));
}

/** A quantity or weight form at the end of the words (R3, R4). */
interface QuantityTail {
  readonly start: number;
  /** Null for `@ 3.25` after a name: the count is elsewhere (`3 x Tea @ 3.25`). */
  readonly quantity: number | null;
  readonly unit: number | null;
  /** Quantity times unit, or weight times price, when a unit is known. */
  readonly product: number | null;
  readonly weight: boolean;
  readonly corrected: boolean;
}

const PER_UNIT_SUFFIXES = ['/kg', '/lb', '/ea', 'perkg', 'perlb', '/each', 'each', 'ea'];

interface OperatorSides {
  readonly k: number;
  readonly end: number;
  /** The words right of the operator, joined, without a per unit suffix. */
  readonly right: string;
  /** The right side ended in `/kg` or `/lb`. */
  readonly perUnit: boolean;
  /** The word left of the operator, with its weight unit word joined on. Empty at the start. */
  readonly left: string;
  readonly leftStart: number;
}

/** The sides of the last operator among the last words, or null when there is none. */
function operatorSides(words: readonly string[], lex: Lexicon): OperatorSides | null {
  let end = words.length;
  if (end > 0 && lex.each.has((words[end - 1] ?? '').toLowerCase())) end -= 1;
  let k = end - 1;
  while (k >= 0 && k >= end - 4 && !OPERATORS.has(words[k] ?? '')) k -= 1;
  if (k < 0 || k < end - 4) return null;
  let right = words.slice(k + 1, end).join('');
  const suffix = PER_UNIT_SUFFIXES.find(
    (s) => right.length > s.length && right.toLowerCase().endsWith(s),
  );
  if (suffix !== undefined) right = right.slice(0, -suffix.length);
  const perUnit = suffix !== undefined && /kg|lb/.test(suffix);
  let leftStart = k - 1;
  let left = words[leftStart] ?? '';
  if (lex.weightUnits.includes(left.toLowerCase()) && leftStart >= 1) {
    leftStart -= 1;
    left = `${words[leftStart] ?? ''}${left}`;
  }
  return { k, end, right, perUnit, left: k === 0 ? '' : left, leftStart };
}

const amountWord = (word: string, cx: RowContext): TextAmount | null =>
  parseAmountWord(word, cx.exponent, cx.lex.marks);

const productOf = (product: number): number | null =>
  product <= MAX_MINOR_AMOUNT ? product : null;

function tail(
  start: number,
  quantity: number | null,
  unit: number | null,
  corrected: boolean,
  product: number | null = unit === null || quantity === null ? null : productOf(unit * quantity),
): QuantityTail {
  return { start, quantity, unit, product, weight: false, corrected };
}

/** R4: `W kg @ U/kg`, a weight times a price per unit, rounded half away from zero. */
function weightTail(sides: OperatorSides, unit: TextAmount, lex: Lexicon): QuantityTail | null {
  const weight = weightWord(sides.left, lex.weightUnits);
  if (weight === null || !(sides.perUnit || weight.unitGiven || sides.left.includes('.'))) {
    return null;
  }
  const product = divRound(BigInt(weight.milli) * BigInt(unit.minor), 1000n, 'halfAwayFromZero');
  return {
    ...tail(sides.leftStart, 1, null, unit.corrected),
    product: productOf(Number(product)),
    weight: true,
  };
}

/** `U x Q` (the price first), `x2` after a name, or `@ 3.25` after a name. */
function nameSideTail(
  sides: OperatorSides,
  unit: TextAmount | null,
  cx: RowContext,
): QuantityTail | null {
  const { k, end, right, left } = sides;
  if (k !== end - 2) return null;
  const q = right === '' ? null : quantityWord(right);
  const u = left === '' ? null : amountWord(left, cx);
  if (q !== null && u !== null && u.minor >= 0)
    return tail(sides.leftStart, q, u.minor, u.corrected);
  if (q !== null && u === null) return tail(k, q, null, false);
  if (unit !== null && unit.minor >= 0 && !sides.perUnit)
    return tail(k, null, unit.minor, unit.corrected);
  return null;
}

/** `Q x U`, `Q @ U`, `U x Q`, `W kg @ U/kg`, or `x Q`, with the operator among the last words. */
function quantityTail(words: readonly string[], cx: RowContext): QuantityTail | null {
  const sides = operatorSides(words, cx.lex);
  if (sides === null) return null;
  const { right, left } = sides;
  const unit = right === '' ? null : amountWord(right, cx);
  const quantity = left === '' ? null : quantityWord(left);
  const unitOk = unit !== null && unit.minor >= 0;
  if (unitOk && quantity !== null && !sides.perUnit) {
    return tail(sides.leftStart, quantity, unit.minor, unit.corrected);
  }
  const weighed = unitOk && left !== '' ? weightTail(sides, unit, cx.lex) : null;
  return weighed ?? nameSideTail(sides, unit, cx);
}

/** R3: a leading count, `2 x Burger`, `2x Burger`, `2 Burger`. */
function leadingQuantity(words: readonly string[]): { quantity: number; from: number } | null {
  const q = quantityWord(words[0] ?? '');
  const next = words[1] ?? '';
  if (q === null || words.length < 2) return null;
  if (OPERATORS.has(next) && words.length >= 3) return { quantity: q, from: 2 };
  return letterCount(next) >= 2 ? { quantity: q, from: 1 } : null;
}

/**
 * D4: quantity and unit price columns at the end of a label, `2 0.50` or `0.50 2`, after a rate
 * (`20%`) or code word, when their product is the line amount.
 */
function tableColumns(
  words: readonly string[],
  line: number,
  cx: RowContext,
): { start: number; quantity: number; unit: number } | null {
  const last = words[words.length - 1] ?? '';
  const end = isRateWord(last) || /^[A-Z]$/.test(last) ? words.length - 1 : words.length;
  if (end < 3 || line <= 0) return null;
  const pair = [words[end - 2] ?? '', words[end - 1] ?? ''];
  for (const [qWord = '', uWord = ''] of [pair, [...pair].reverse()]) {
    const q = quantityWord(qWord);
    const u = amountWord(uWord, cx);
    const decimals = cx.exponent === 0 || /[.,]/.test(uWord);
    if (q !== null && u !== null && u.minor * q === line && decimals) {
      return { start: end - 2, quantity: q, unit: u.minor };
    }
  }
  return null;
}

/** Letters of the label that are not operators or flags. */
const nameLetters = (words: readonly string[]): number =>
  words
    .filter((w) => !OPERATORS.has(w) && !/^[A-Z]$/.test(w))
    .reduce((n, w) => n + letterCount(w), 0);

function itemShape(words: readonly string[], amount: TextAmount, cx: RowContext): RowShape {
  // D4: the exact product of table columns is a stronger sign than a size (`4x40`) in the name.
  const cols = tableColumns(words, amount.minor, cx);
  if (cols !== null && nameLetters(words.slice(0, cols.start)) >= 2) {
    const name = itemName(words.slice(0, cols.start));
    return { t: 'item', name, quantity: cols.quantity, unit: cols.unit, amount };
  }
  let name = words;
  let quantity = 1;
  let unit: number | null = null;
  const qt = quantityTail(words, cx);
  if (qt !== null && nameLetters(words.slice(0, qt.start)) >= 2) {
    name = words.slice(0, qt.start);
    quantity = qt.quantity ?? 1;
    unit = qt.weight ? null : qt.unit;
  }
  const lead = leadingQuantity(name);
  if (lead !== null && (qt === null || qt.quantity === null || qt.quantity === 1)) {
    quantity = lead.quantity;
    name = name.slice(lead.from);
  }
  if (unit !== null && unit * quantity !== amount.minor) unit = null;
  return { t: 'item', name: itemName(name), quantity, unit, amount };
}

function shapeWithoutAmount(text: string, words: readonly string[], cx: RowContext): RowShape {
  const plain = letterWords(text);
  if (isColumnHeader(plain, cx.lex)) return { t: 'colhead' };
  const kw = matchKeyword(foldWords(text), cx.lex);
  if (kw !== null && kw !== 'info' && kw !== 'noise') {
    return { t: 'kw', kw, amount: null, included: countIn(plain, cx.lex.included) > 0 };
  }
  // A quantity or weight form with no line total after it: an item, or a quantity row.
  const qt = quantityTail(words, cx);
  if (qt !== null && qt.product !== null && qt.quantity !== null) {
    const amount: TextAmount = { minor: qt.product, corrected: qt.corrected, code: null };
    const before = words.slice(0, qt.start);
    if (nameLetters(before) >= 2) {
      const unit = qt.weight ? null : qt.unit;
      return { t: 'item', name: itemName(before), quantity: qt.quantity, unit, amount };
    }
    return qt.weight
      ? { t: 'weight', amount, printed: false }
      : { t: 'qty', quantity: qt.quantity, unit: qt.unit ?? 0, amount, printed: false };
  }
  if (letterCount(text) === 0) return { t: 'sep' };
  const first = text[0] ?? '';
  return {
    t: 'name',
    name: itemName(words),
    noise: kw === 'info' || kw === 'noise' || isNoise(text, plain, cx.lex),
    modifier: /^[+\->]/.test(text) || cx.lex.modifier.has(plain[0] ?? ''),
    lowerStart: isLower(first),
  };
}

function shapeWithAmount(
  label: readonly string[],
  amount: TextAmount,
  percent: boolean,
  cx: RowContext,
): RowShape {
  const letters = nameLetters(label);
  if (percent && letters === 0) return { t: 'pct' };
  const kw = matchKeyword(foldWords(label.join(' ')), cx.lex);
  if (kw !== null) {
    const included = countIn(letterWords(label.join(' ')), cx.lex.included) > 0;
    return { t: 'kw', kw, amount, included };
  }
  // Only a quantity or weight form with its line total.
  const qt = quantityTail(label, cx);
  if (qt !== null && nameLetters(label.slice(0, qt.start)) < 2) {
    if (qt.weight) return { t: 'weight', amount, printed: true };
    if (qt.unit !== null && qt.quantity !== null) {
      return { t: 'qty', quantity: qt.quantity, unit: qt.unit, amount, printed: true };
    }
  }
  // `2 @` or `Coffee 2 @` and then the unit price: the line is the count times the price.
  const q = OPERATORS.has(label[label.length - 1] ?? '')
    ? quantityWord(label[label.length - 2] ?? '')
    : null;
  const product = q !== null && amount.minor >= 0 ? productOf(amount.minor * q) : null;
  const count =
    q !== null && product !== null ? { quantity: q, amount: { ...amount, minor: product } } : null;
  if (letters < 2) {
    return count !== null && label.length === 2
      ? { t: 'qty', ...count, unit: amount.minor, printed: false }
      : { t: 'price', amount };
  }
  if (count !== null) {
    return { t: 'item', name: itemName(label.slice(0, -2)), ...count, unit: amount.minor };
  }
  return itemShape(label, amount, cx);
}

/** What one row of text says on its own (rules R1 to R8 that need only the row). */
export function analyzeRow(text: string, cx: RowContext): RowShape {
  if (text === '') return { t: 'blank' };
  const words = splitWords(text);
  const trailing = trailingAmount(words, cx.exponent, cx.lex.marks);
  if (trailing === null) return shapeWithoutAmount(text, words, cx);
  const label = words.slice(0, trailing.start);
  return shapeWithAmount(label, trailing.amount, text.includes('%'), cx);
}
