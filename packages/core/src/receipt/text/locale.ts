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
  /** Words of the coded item layout reader (layout.ts). */
  readonly layout: ReceiptLayoutWords;
}

/**
 * Phrases of the coded item layout (layout.ts): receipts that print a tax code after each line
 * amount, often with an item number row under the name. Phrases are matched on folded words
 * (as the keyword rules). A leading `^` anchors a phrase at the first word of the row.
 */
export interface ReceiptLayoutWords {
  /**
   * Phrases of the card slip. A row with one closes the item list, and nothing of it is kept
   * (it may hold card, merchant, or terminal numbers).
   */
  readonly paymentBlock: readonly string[];
  /** Marker rows printed between items ("bottom of basket"). Never an item, never a name. */
  readonly markers: readonly string[];
  /** The printed count of items ("items sold"). */
  readonly itemCount: readonly string[];
  /** The printed savings ("savings", "you saved"). */
  readonly savings: readonly string[];
  /** The coupon count word after the savings ("11 coupons"). */
  readonly coupons: readonly string[];
  /** Words of a tax table header ("VAT code", "Excl VAT"). Two are needed, one of `taxWords`. */
  readonly taxTableHeader: readonly string[];
  /** Words that name the tax ("vat", "tax"). */
  readonly taxWords: readonly string[];
  /** Words of a total that excludes the tax ("excl", "net", "subtotal"). */
  readonly exclWords: readonly string[];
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
