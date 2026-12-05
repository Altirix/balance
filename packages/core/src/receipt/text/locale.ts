import { RECEIPT_TEXT_EN } from './locale-en';
import type { ReceiptTextLocale } from './types';

/*
 * Shape of a keyword table. One table file for each language (`locale-<code>.ts`). Adding a
 * language is a data change: a new file, a new value of `ReceiptTextLocale`, and tests.
 */

/** What a keyword row means. */
export type RowKeyword =
  /** Text with an amount that is neither an item nor part of the bill ("Total items 5"). */
  | 'info'
  /** Header or footer text such as a VAT number. Never an item. */
  | 'noise'
  /** A payment or change row. Not an item. Closes the item list. */
  | 'payment'
  | 'subtotal'
  /** Starts a block of suggested tips, which are not part of the bill. */
  | 'suggest'
  | 'tip'
  | 'service'
  | 'tax'
  | 'discount'
  /** A sum of the discounts above. Ignored when a discount row was already read. */
  | 'discount_summary'
  /** A total. The parser keeps the largest one, the last of equals. */
  | 'total';

/** One rule: the first rule (in table order) with a matching phrase sets the row kind. */
export interface KeywordRule {
  readonly kind: RowKeyword;
  /** Phrases in plain lower case, words split by spaces, as printed on receipts. */
  readonly phrases: readonly string[];
}

/** The language data of the parser. */
export interface ReceiptTextLocaleTable {
  readonly locale: ReceiptTextLocale;
  /**
   * Decimal marks that the parser accepts, the preferred one first. The other mark is read as a
   * thousands separator when it groups 3 digits. A mark that is not listed is never decimal.
   */
  readonly decimalMarks: readonly ('.' | ',')[];
  /** Ordered keyword rules. */
  readonly rules: readonly KeywordRule[];
  /** Words that mark a tax row as included in the prices ("VAT incl."). */
  readonly includedWords: readonly string[];
  /** Words of a column header row of the item list ("Qty Description Price"). */
  readonly columnHeaderWords: readonly string[];
  /** Words of the header of a VAT summary table. Two of them, one of `vatTableKeyWords`. */
  readonly vatTableWords: readonly string[];
  /** At least one of these must be in a VAT table header. */
  readonly vatTableKeyWords: readonly string[];
  /** Words at the start of a modifier row of the item above ("with", "no", "extra"). */
  readonly modifierWords: readonly string[];
  /** Header and footer words: a row with one of them never joins an item name. */
  readonly noiseWords: readonly string[];
  /** Words after a unit price ("each", "ea"). */
  readonly eachWords: readonly string[];
  /** Weight units ("kg", "lb"). */
  readonly weightUnits: readonly string[];
}

const TABLES: Readonly<Record<ReceiptTextLocale, ReceiptTextLocaleTable>> = {
  en: RECEIPT_TEXT_EN,
};

/** The table of a locale. An unknown value falls back to English. */
export function localeTable(locale: ReceiptTextLocale): ReceiptTextLocaleTable {
  return Object.prototype.hasOwnProperty.call(TABLES, locale) ? TABLES[locale] : TABLES.en;
}

/** The locales that have a keyword table, for a language picker. */
export function receiptTextLocales(): ReceiptTextLocale[] {
  return Object.keys(TABLES) as ReceiptTextLocale[];
}
