import { MAX_MINOR_AMOUNT } from '@balance/schema';
import { divRound } from '../../money/rounding';
import {
  isRateWord,
  parseAmountWord,
  quantityWord,
  trailingAmount,
  weightWord,
  type TextAmount,
} from './amount';
import { cleanName } from './clean';
import type { ReceiptTextLocaleTable, RowKeyword } from './locale';
import {
  OPERATORS,
  digitCount,
  foldWords,
  letterCount,
  letterWords,
  splitWords,
  withinOneEdit,
} from './words';

/*
 * What one visual row says, on its own (04 Algorithms section 3.10, rules R1 to R8). The order of
 * the rows is used later, in parse.ts.
 */

/** The meaning of one row. */
export type RowShape =
  | { readonly t: 'blank' }
  /** No letters and no amount: a rule line such as `-----`. */
  | { readonly t: 'sep' }
  /** Column header of the item list. */
  | { readonly t: 'colhead' }
  /** Header of a VAT summary table. */
  | { readonly t: 'vathead' }
  | {
      readonly t: 'kw';
      readonly kw: RowKeyword;
      readonly amount: TextAmount | null;
      /** The label says the tax is included in the prices. */
      readonly included: boolean;
    }
  /** Only a percent and an amount, such as a suggested tip `18% 5.40`. */
  | { readonly t: 'pct' }
  | {
      readonly t: 'item';
      readonly name: string;
      readonly quantity: number;
      readonly unit: number | null;
      readonly amount: TextAmount;
    }
  /** Only a quantity form (`2 x 3.50`, with or without the line total). */
  | {
      readonly t: 'qty';
      readonly quantity: number;
      readonly unit: number;
      /** The line total printed on the row, or the product. */
      readonly amount: TextAmount;
      readonly printed: boolean;
    }
  /** Only a weight form (`0.452 kg @ 2.99/kg`, with or without the line total). */
  | { readonly t: 'weight'; readonly amount: TextAmount; readonly printed: boolean }
  /** Only an amount. */
  | { readonly t: 'price'; readonly amount: TextAmount }
  /** Text and no amount. */
  | {
      readonly t: 'name';
      readonly name: string;
      readonly noise: boolean;
      readonly modifier: boolean;
      readonly lowerStart: boolean;
    };

/** A row with the facts that the table rules need. */
export interface RowFacts {
  readonly shape: RowShape;
  /** Amounts of the words that read as an amount on their own, in order. */
  readonly amounts: readonly number[];
  readonly percent: boolean;
  /** Folded words of the label. */
  readonly folded: readonly string[];
}

/** A keyword phrase in folded words. */
interface CompiledPhrase {
  readonly kind: RowKeyword;
  readonly words: readonly string[];
  readonly anchored: boolean;
}

/** The locale table, prepared once. */
export interface PreparedLocale {
  readonly table: ReceiptTextLocaleTable;
  readonly phrases: readonly CompiledPhrase[];
  readonly included: ReadonlySet<string>;
  readonly columnHeader: ReadonlySet<string>;
  readonly vatTable: ReadonlySet<string>;
  readonly vatTableKey: ReadonlySet<string>;
  readonly modifier: ReadonlySet<string>;
  readonly noise: ReadonlySet<string>;
  readonly each: ReadonlySet<string>;
  readonly weightUnits: readonly string[];
}

const PREPARED = new WeakMap<ReceiptTextLocaleTable, PreparedLocale>();

/** Prepares a locale table (cached for each table object). */
export function prepareLocale(table: ReceiptTextLocaleTable): PreparedLocale {
  const cached = PREPARED.get(table);
  if (cached !== undefined) return cached;
  const phrases: CompiledPhrase[] = [];
  for (const rule of table.rules) {
    for (const phrase of rule.phrases) {
      const anchored = phrase.startsWith('^');
      const words = foldWords(anchored ? phrase.slice(1) : phrase);
      if (words.length > 0) phrases.push({ kind: rule.kind, words, anchored });
    }
  }
  const prepared: PreparedLocale = {
    table,
    phrases,
    included: new Set(table.includedWords),
    columnHeader: new Set(table.columnHeaderWords),
    vatTable: new Set(table.vatTableWords),
    vatTableKey: new Set(table.vatTableKeyWords),
    modifier: new Set(table.modifierWords),
    noise: new Set(table.noiseWords),
    each: new Set(table.eachWords),
    weightUnits: table.weightUnits,
  };
  PREPARED.set(table, prepared);
  return prepared;
}

/** Phrases must start within the first words of a label. */
const KEYWORD_START_WORDS = 3;
/** Folded words this long (keyword and label) may differ by one letter. */
const FUZZY_MIN_LENGTH = 6;

export function wordMatches(keyword: string, word: string): boolean {
  if (keyword === word) return true;
  return (
    keyword.length >= FUZZY_MIN_LENGTH &&
    word.length >= FUZZY_MIN_LENGTH &&
    withinOneEdit(keyword, word)
  );
}

/** R5: the first keyword rule with a phrase in the label, or null. */
export function matchKeyword(folded: readonly string[], locale: PreparedLocale): RowKeyword | null {
  for (const phrase of locale.phrases) {
    const last = phrase.anchored ? 0 : KEYWORD_START_WORDS - 1;
    for (let p = 0; p <= last && p + phrase.words.length <= folded.length; p += 1) {
      let all = true;
      for (let k = 0; k < phrase.words.length; k += 1) {
        if (!wordMatches(phrase.words[k] ?? '', folded[p + k] ?? '')) {
          all = false;
          break;
        }
      }
      if (all) return phrase.kind;
    }
  }
  return null;
}

function countIn(words: readonly string[], set: ReadonlySet<string>): number {
  let n = 0;
  for (const w of words) if (set.has(w)) n += 1;
  return n;
}

function isColumnHeader(words: readonly string[], locale: PreparedLocale): boolean {
  if (words.length === 0 || words.length > 6) return false;
  if (countIn(words, locale.columnHeader) !== words.length) return false;
  // "Total amount" alone is a total without its amount, not a header.
  return words.length >= 2 && words.some((w) => w !== 'total' && w !== 'amount');
}

function isVatHeader(words: readonly string[], locale: PreparedLocale): boolean {
  return (
    words.length <= 8 &&
    countIn(words, locale.vatTable) >= 2 &&
    countIn(words, locale.vatTableKey) >= 1
  );
}

/** R7: header and footer text (address, phone, date, time, card digits, web address). */
function isNoise(text: string, words: readonly string[], locale: PreparedLocale): boolean {
  if (countIn(words, locale.noise) > 0) return true;
  if (digitCount(text) >= 6) return true;
  let masked = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] ?? '';
    if (ch === 'X' || ch === 'x' || ch === '*') {
      masked += 1;
      if (masked >= 4) return true;
    } else masked = 0;
    // A time (12:30) or a date (05/12/26).
    if ((ch === ':' || ch === '/') && i > 0) {
      const a = text[i - 1] ?? '';
      const b = text[i + 1] ?? '';
      if (a >= '0' && a <= '9' && b >= '0' && b <= '9') return true;
    }
    if (ch === '@' && i > 0 && letterCount(text[i - 1] ?? '') > 0) return true;
  }
  return false;
}

/** True when the word holds no letter and no digit (`...`, `--`, `*`). */
function isPunctuation(word: string): boolean {
  return letterCount(word) === 0 && digitCount(word) === 0;
}

const TRIM_END = new Set(['.', ':', '*', '_', '=', '~', '-', '#', '|']);
const TRIM_START = new Set([...TRIM_END, '>', '+']);

/** Item name from the label words: no product code in front, no leader dots or flags around. */
export function itemName(words: readonly string[]): string {
  let from = 0;
  let to = words.length;
  // A product code (5 digits or more, digits only) in front of the name.
  const first = words[0] ?? '';
  if (first.length >= 5 && digitCount(first) === first.length) from = 1;
  while (from < to && isPunctuation(words[from] ?? '')) from += 1;
  while (to > from && isPunctuation(words[to - 1] ?? '')) to -= 1;
  let text = words.slice(from, to).join(' ');
  let a = 0;
  let b = text.length;
  while (a < b && TRIM_START.has(text[a] ?? '')) a += 1;
  while (b > a && TRIM_END.has(text[b - 1] ?? '')) b -= 1;
  text = text.slice(a, b);
  return cleanName(text);
}

/** A quantity or weight form at the end of the words (R3, R4). */
interface QuantityTail {
  /** Index of the first word of the form. */
  readonly start: number;
  /** Null for `@ 3.25` after a name: the count is elsewhere (`3 x Tea @ 3.25`). */
  readonly quantity: number | null;
  /** Unit price, or null for `x2` without one. */
  readonly unit: number | null;
  /** The product (quantity times unit, or weight times price), when a unit is known. */
  readonly product: number | null;
  readonly weight: boolean;
  readonly corrected: boolean;
}

const PER_UNIT_SUFFIXES = ['/kg', '/lb', '/ea', 'perkg', 'perlb', '/each', 'each', 'ea'];

/**
 * Finds `Q x U`, `Q @ U`, `U x Q`, `W kg @ U/kg`, or `x Q` at the end of the words. The operator
 * must be one of the last 3 words. Bounded work: a few words are read.
 */
export function quantityTail(
  words: readonly string[],
  exponent: number,
  locale: PreparedLocale,
): QuantityTail | null {
  const marks = locale.table.decimalMarks;
  let end = words.length;
  if (end > 0 && locale.each.has((words[end - 1] ?? '').toLowerCase())) end -= 1;
  for (let k = end - 1; k >= 0 && k >= end - 4; k -= 1) {
    if (!OPERATORS.has(words[k] ?? '')) continue;
    // Right side: the unit price, maybe with `/kg` glued or as the next word.
    let right = words.slice(k + 1, end).join('');
    let perUnit = false;
    for (const suffix of PER_UNIT_SUFFIXES) {
      if (right.length > suffix.length && right.toLowerCase().endsWith(suffix)) {
        right = right.slice(0, -suffix.length);
        perUnit = suffix.includes('kg') || suffix.includes('lb');
        break;
      }
    }
    // Left side: a quantity, or a weight (the unit may be its own word).
    let leftStart = k - 1;
    let left = words[leftStart] ?? '';
    if (locale.weightUnits.includes(left.toLowerCase()) && leftStart >= 1) {
      leftStart -= 1;
      left = `${words[leftStart] ?? ''}${left}`;
    }
    if (k === 0) left = '';
    const unit = right === '' ? null : parseAmountWord(right, exponent, marks);
    const quantity = left === '' ? null : quantityWord(left);
    if (unit !== null && unit.minor >= 0 && quantity !== null && !perUnit) {
      const product = unit.minor * quantity;
      return {
        start: leftStart,
        quantity,
        unit: unit.minor,
        product: product <= MAX_MINOR_AMOUNT ? product : null,
        weight: false,
        corrected: unit.corrected,
      };
    }
    if (unit !== null && unit.minor >= 0 && left !== '') {
      const weight = weightWord(left, locale.weightUnits);
      if (weight !== null && (perUnit || weight.unitGiven || left.includes('.'))) {
        const product = Number(
          divRound(BigInt(weight.milli) * BigInt(unit.minor), 1000n, 'halfAwayFromZero'),
        );
        return {
          start: leftStart,
          quantity: 1,
          unit: null,
          product: product <= MAX_MINOR_AMOUNT ? product : null,
          weight: true,
          corrected: unit.corrected,
        };
      }
    }
    // `U x Q`: the price first.
    const reversedQ = right === '' ? null : quantityWord(right);
    const reversedU = left === '' ? null : parseAmountWord(left, exponent, marks);
    if (reversedQ !== null && reversedU !== null && reversedU.minor >= 0 && k === end - 2) {
      const product = reversedU.minor * reversedQ;
      return {
        start: leftStart,
        quantity: reversedQ,
        unit: reversedU.minor,
        product: product <= MAX_MINOR_AMOUNT ? product : null,
        weight: false,
        corrected: reversedU.corrected,
      };
    }
    // `x2` after a name: a quantity, no unit price.
    if (reversedQ !== null && k === end - 2 && reversedU === null) {
      return {
        start: k,
        quantity: reversedQ,
        unit: null,
        product: null,
        weight: false,
        corrected: false,
      };
    }
    // `@ 3.25` after a name: a unit price, the count is in front of the name.
    if (unit !== null && unit.minor >= 0 && k === end - 2 && !perUnit) {
      return {
        start: k,
        quantity: null,
        unit: unit.minor,
        product: null,
        weight: false,
        corrected: unit.corrected,
      };
    }
    return null;
  }
  return null;
}

/** Leading count (R3): `2 x Burger`, `2x Burger`, `2 Burger`. */
function leadingQuantity(words: readonly string[]): { quantity: number; from: number } | null {
  const q = quantityWord(words[0] ?? '');
  if (q === null || words.length < 2) return null;
  const next = words[1] ?? '';
  if (OPERATORS.has(next) && words.length >= 3) return { quantity: q, from: 2 };
  if (letterCount(next) >= 2) return { quantity: q, from: 1 };
  return null;
}

/**
 * The quantity and unit price columns at the end of a label (D4): `2 0.50` or `0.50 2`, after
 * skipping a rate (`20%`) or code word, when their product is the line amount. Null otherwise.
 */
function tableColumns(
  words: readonly string[],
  line: number,
  exponent: number,
  locale: PreparedLocale,
): { start: number; quantity: number; unit: number } | null {
  const marks = locale.table.decimalMarks;
  let end = words.length;
  const last = words[end - 1] ?? '';
  if (isRateWord(last) || (last.length === 1 && last >= 'A' && last <= 'Z')) end -= 1;
  if (end < 3 || line <= 0) return null;
  const a = words[end - 2] ?? '';
  const b = words[end - 1] ?? '';
  const forward = { q: quantityWord(a), u: parseAmountWord(b, exponent, marks) };
  if (forward.q !== null && forward.u !== null && forward.u.minor * forward.q === line) {
    if (!(exponent > 0 && !b.includes('.') && !b.includes(','))) {
      return { start: end - 2, quantity: forward.q, unit: forward.u.minor };
    }
  }
  const back = { u: parseAmountWord(a, exponent, marks), q: quantityWord(b) };
  if (back.q !== null && back.u !== null && back.u.minor * back.q === line) {
    if (!(exponent > 0 && !a.includes('.') && !a.includes(','))) {
      return { start: end - 2, quantity: back.q, unit: back.u.minor };
    }
  }
  return null;
}

/** Letters of the label that are not operators or flags. */
function nameLetters(words: readonly string[]): number {
  let n = 0;
  for (const w of words) {
    if (OPERATORS.has(w)) continue;
    if (w.length === 1 && w >= 'A' && w <= 'Z') continue;
    n += letterCount(w);
  }
  return n;
}

/** Item from label words and the line amount: quantity forms read, name cleaned. */
function itemShape(
  words: readonly string[],
  amount: TextAmount,
  exponent: number,
  locale: PreparedLocale,
): RowShape {
  let name = words;
  let quantity = 1;
  let unit: number | null = null;
  // D4: table columns, `Name 2 0.50 1.00` (quantity, unit price, line), maybe with a VAT rate
  // or code column between: the quantity times the unit price must be the line. Checked first:
  // the exact product is a stronger sign than a size such as `4x40` in the name.
  const cols = tableColumns(words, amount.minor, exponent, locale);
  if (cols !== null && nameLetters(words.slice(0, cols.start)) >= 2) {
    return {
      t: 'item',
      name: itemName(words.slice(0, cols.start)),
      quantity: cols.quantity,
      unit: cols.unit,
      amount,
    };
  }
  const tail = quantityTail(words, exponent, locale);
  if (tail !== null && nameLetters(words.slice(0, tail.start)) >= 2) {
    name = words.slice(0, tail.start);
    quantity = tail.quantity ?? 1;
    unit = tail.weight ? null : tail.unit;
  }
  const lead = leadingQuantity(name);
  if (lead !== null && (tail === null || tail.quantity === null || tail.quantity === 1)) {
    quantity = lead.quantity;
    name = name.slice(lead.from);
  }
  if (unit !== null && unit * quantity !== amount.minor) unit = null;
  return { t: 'item', name: itemName(name), quantity, unit, amount };
}

/** Facts of one row of text (rules R1 to R8 that need only the row). */
export function analyzeRow(text: string, exponent: number, locale: PreparedLocale): RowFacts {
  if (text === '') return { shape: { t: 'blank' }, amounts: [], percent: false, folded: [] };
  const marks = locale.table.decimalMarks;
  const words = splitWords(text);
  const amounts: number[] = [];
  let percent = false;
  for (const w of words) {
    if (w.includes('%')) percent = true;
    const read = parseAmountWord(w, exponent, marks);
    if (read !== null) amounts.push(read.minor);
  }
  const trailing = trailingAmount(words, exponent, marks);
  if (trailing === null) {
    const folded = foldWords(text);
    const plain = letterWords(text);
    if (isColumnHeader(plain, locale)) return { shape: { t: 'colhead' }, amounts, percent, folded };
    if (isVatHeader(plain, locale)) return { shape: { t: 'vathead' }, amounts, percent, folded };
    const kw = matchKeyword(folded, locale);
    if (kw !== null && kw !== 'info' && kw !== 'noise') {
      return {
        shape: { t: 'kw', kw, amount: null, included: countIn(plain, locale.included) > 0 },
        amounts,
        percent,
        folded,
      };
    }
    const tail = quantityTail(words, exponent, locale);
    if (tail !== null && tail.product !== null && tail.quantity !== null) {
      const amount: TextAmount = { minor: tail.product, corrected: tail.corrected, code: null };
      const before = words.slice(0, tail.start);
      if (nameLetters(before) >= 2) {
        return {
          shape: {
            t: 'item',
            name: itemName(before),
            quantity: tail.quantity,
            unit: tail.weight ? null : tail.unit,
            amount,
          },
          amounts,
          percent,
          folded,
        };
      }
      return {
        shape: tail.weight
          ? { t: 'weight', amount, printed: false }
          : { t: 'qty', quantity: tail.quantity, unit: tail.unit ?? 0, amount, printed: false },
        amounts,
        percent,
        folded,
      };
    }
    if (letterCount(text) > 0) {
      const first = text[0] ?? '';
      return {
        shape: {
          t: 'name',
          name: itemName(words),
          noise: kw === 'info' || kw === 'noise' || isNoise(text, plain, locale),
          modifier:
            first === '+' || first === '-' || first === '>' || locale.modifier.has(plain[0] ?? ''),
          lowerStart: first >= 'a' && first <= 'z',
        },
        amounts,
        percent,
        folded,
      };
    }
    return { shape: { t: 'sep' }, amounts, percent, folded };
  }

  const amount = trailing.amount;
  const label = words.slice(0, trailing.start);
  const labelText = label.join(' ');
  const folded = foldWords(labelText);
  const letters = nameLetters(label);
  if (percent && letters === 0) return { shape: { t: 'pct' }, amounts, percent, folded };
  const kw = matchKeyword(folded, locale);
  if (kw !== null) {
    const plain = letterWords(labelText);
    return {
      shape: { t: 'kw', kw, amount, included: countIn(plain, locale.included) > 0 },
      amounts,
      percent,
      folded,
    };
  }
  // A row that is only a quantity or weight form with its line total.
  const tail = quantityTail(label, exponent, locale);
  if (tail !== null && nameLetters(label.slice(0, tail.start)) < 2) {
    if (tail.weight) {
      return { shape: { t: 'weight', amount, printed: true }, amounts, percent, folded };
    }
    if (tail.unit !== null && tail.quantity !== null) {
      return {
        shape: { t: 'qty', quantity: tail.quantity, unit: tail.unit, amount, printed: true },
        amounts,
        percent,
        folded,
      };
    }
  }
  if (letters < 2) {
    // `2 @` and then the unit price: the row has no line total.
    const op = label[label.length - 1] ?? '';
    const q = quantityWord(label[label.length - 2] ?? '');
    if (OPERATORS.has(op) && q !== null && label.length === 2 && amount.minor >= 0) {
      const product = amount.minor * q;
      if (product <= MAX_MINOR_AMOUNT) {
        return {
          shape: {
            t: 'qty',
            quantity: q,
            unit: amount.minor,
            amount: { ...amount, minor: product },
            printed: false,
          },
          amounts,
          percent,
          folded,
        };
      }
    }
    return { shape: { t: 'price', amount }, amounts, percent, folded };
  }
  // `Coffee 2 @` and then the unit price: the amount is a unit price.
  const op = label[label.length - 1] ?? '';
  const q = quantityWord(label[label.length - 2] ?? '');
  if (OPERATORS.has(op) && q !== null && amount.minor >= 0) {
    const product = amount.minor * q;
    if (product <= MAX_MINOR_AMOUNT) {
      return {
        shape: {
          t: 'item',
          name: itemName(label.slice(0, -2)),
          quantity: q,
          unit: amount.minor,
          amount: { ...amount, minor: product },
        },
        amounts,
        percent,
        folded,
      };
    }
  }
  return { shape: itemShape(label, amount, exponent, locale), amounts, percent, folded };
}
