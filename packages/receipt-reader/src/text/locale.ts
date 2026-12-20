import type { ReceiptTextLocale } from './types';
import { foldWords, withinOneEdit } from './words';

/*
 * The keyword tables of the receipt reader (D33, 04 Algorithms 3.10 R5), and their matcher.
 */

export type RowKeyword =
  | 'info' // text with an amount that is no part of the bill ("Total items 5")
  | 'noise' // header or footer text such as a VAT number
  | 'payment' // closes the item list
  | 'subtotal'
  | 'suggest' // starts a block of suggested tips, no part of the bill
  | 'tip'
  | 'service'
  | 'tax'
  | 'discount'
  | 'discount_summary' // a sum of the discounts above, ignored when a discount row was read
  | 'total'
  | 'note' // B3: a note under a bill line ("Offer end date: 29th August 2027")
  | 'balance_open' // B1: the account balance before the bill, not a payment
  | 'balance_close'; // B1: the account balance after the bill

interface LocaleWords {
  readonly decimalMarks: readonly ('.' | ',')[];
  /** R5: the first rule in this order with a phrase in the first 3 words of the label wins. */
  readonly keywords: readonly (readonly [RowKeyword, string])[];
  readonly included: string;
  readonly columnHeader: string;
  readonly modifier: string;
  readonly noise: string;
  readonly each: string;
  readonly weightUnits: string;
  /** Card slip rows: one closes the item list and nothing of it is kept (card numbers). */
  readonly paymentBlock: string;
  readonly markers: string;
  readonly itemCount: string;
  readonly savings: string;
  readonly coupons: string;
  /** Two of these, one of `taxWords`, make a tax table header. */
  readonly taxTableHeader: string;
  readonly taxWords: string;
  readonly exclWords: string;
}

const EN: LocaleWords = {
  decimalMarks: ['.', ','],
  keywords: [
    [
      'info',
      'total items, total item, items sold, item count, number of items, no of items, total savings, total saving, total saved, you saved, you save, your savings, points, rewards',
    ],
    [
      'noise',
      'vat no, vat number, vat reg, gst no, gst reg, tax id, tax no, abn, tel, phone, auth, terminal, merchant',
    ],
    ['total', 'total incl, total inc, total including, total to pay, balance due'],
    // B1: balances come before the payment words: "Balance Credit £24.88" is no card payment.
    [
      'balance_open',
      'balance brought forward, brought forward, previous balance, opening balance, balance from last bill, balance from your last bill',
    ],
    [
      'balance_close',
      'balance carried forward, carried forward, closing balance, new balance, account balance, your balance, ^balance',
    ],
    ['note', 'offer end date, offer ends, offer end, valid until, credit goes towards'],
    [
      'payment',
      'amount tendered, tendered, ^cash, ^change, ^card, card payment, credit card, debit card, gift card, visa, mastercard, master card, amex, american express, maestro, debit, credit, contactless, eftpos, apple pay, google pay, ^paid, amount paid, payment',
    ],
    ['subtotal', 'subtotal, sub total, total before tax, total excl, net total'],
    ['suggest', 'suggested, tip guide, gratuity guide, tip suggestions'],
    ['tip', 'tip, tips, gratuity, gratuities'],
    // D2: fees of delivery and booking apps are shared like a service charge.
    [
      'service',
      'service charge, service, svc chg, svc, serv chg, delivery fee, delivery charge, marketplace fee, booking fee, small order fee, platform fee, packaging fee',
    ],
    ['tax', 'sales tax, tax, taxes, vat, gst, hst, pst, qst'],
    ['discount_summary', 'total discount, total discounts, discount total, discounts total'],
    [
      'discount',
      'discount, discounts, ^disc, coupon, savings, saving, promo, voucher, reduction, markdown, promotion, promotions, price cut',
    ],
    ['total', 'grand total, total, total due, amount due, to pay, amount payable, total amount'],
  ],
  included: 'incl, inc, included, including',
  columnHeader:
    'qty, detail, details, quantity, description, item, items, price, amount, each, unit, total',
  modifier: 'with, w, no, add, extra, without, sub, side',
  noise:
    'tel, phone, fax, www, http, https, com, street, st, road, rd, ave, avenue, date, time, table, server, cashier, till, store, receipt, invoice, order, check, guests, covers, thank, thanks, welcome, visit, reg, ref, auth, terminal, merchant',
  each: 'each, ea',
  weightUnits: 'kg, lb, lbs, g',
  paymentBlock:
    'approved, declined, approval code, auth code, authorisation code, authorization code, merchant id, merchant, terminal id, tran id, transaction id, ^aid, ^pan, no cvm, cvm, please keep, card number, expiry, pin verified',
  markers:
    'start of retrieval, end of retrieval, retrieval number, bottom of basket, bob count, items in basket',
  // `number items`: the reader may drop the short `of` (`TOTAL NUMBER ITEMS`).
  itemCount: 'items sold, number of items, number items, item count, total items, no of items',
  savings: 'savings, saving, you saved, total saved, you save, total discount, total discounts',
  coupons: 'coupon, coupons',
  taxTableHeader: 'vat, tax, code, rate, net, gross, excl, incl, amount',
  taxWords: 'vat, tax, gst',
  // `EXC` and `EX` as Costco prints them (`TOTAL(EXC.VAT`, `TOTAL EX VAT`).
  exclWords: 'excl, exc, ex, exclusive, excluding, net, subtotal, sub',
};

export interface Phrase {
  readonly words: readonly string[];
  readonly anchored: boolean;
}

const list = (text: string): string[] => text.split(', ');
const phrases = (text: string): Phrase[] =>
  list(text).map((p) => ({ words: foldWords(p.replace('^', '')), anchored: p.startsWith('^') }));
const folded = (text: string): Set<string> => new Set(list(text).flatMap(foldWords));

function lexicon(words: LocaleWords) {
  return {
    marks: words.decimalMarks,
    keywords: words.keywords.flatMap(([kind, text]) => phrases(text).map((p) => ({ ...p, kind }))),
    included: new Set(list(words.included)),
    columnHeader: new Set(list(words.columnHeader)),
    modifier: new Set(list(words.modifier)),
    noise: new Set(list(words.noise)),
    each: new Set(list(words.each)),
    weightUnits: list(words.weightUnits),
    paymentBlock: phrases(words.paymentBlock),
    markers: phrases(words.markers),
    itemCount: phrases(words.itemCount),
    savings: phrases(words.savings),
    coupons: phrases(words.coupons),
    taxTableHeader: folded(words.taxTableHeader),
    taxWords: folded(words.taxWords),
    exclWords: folded(words.exclWords),
  };
}

export type Lexicon = ReturnType<typeof lexicon>;

/** What reading a row needs: the decimals of the currency and the words of the locale. */
export interface RowContext {
  readonly exponent: number;
  readonly lex: Lexicon;
}

const LEXICONS: Readonly<Record<ReceiptTextLocale, Lexicon>> = { en: lexicon(EN) };

/** The table of a locale. An unknown value falls back to English. */
export function lexiconOf(locale: ReceiptTextLocale): Lexicon {
  return Object.prototype.hasOwnProperty.call(LEXICONS, locale) ? LEXICONS[locale] : LEXICONS.en;
}

const wordMatches = (keyword: string, word: string): boolean =>
  keyword === word || (keyword.length >= 6 && word.length >= 6 && withinOneEdit(keyword, word));

/** True when the phrase starts at a word up to `lastStart`. */
function phraseAt(folded: readonly string[], phrase: Phrase, lastStart: number): boolean {
  const last = phrase.anchored ? 0 : lastStart;
  for (let at = 0; at <= last && at + phrase.words.length <= folded.length; at += 1) {
    if (phrase.words.every((word, k) => wordMatches(word, folded[at + k] ?? ''))) return true;
  }
  return false;
}

export const hasPhrase = (folded: readonly string[], list: readonly Phrase[]): boolean =>
  list.some((p) => phraseAt(folded, p, folded.length - p.words.length));

/** R5: the first keyword rule with a phrase in the first 3 words of the label, or null. */
export const matchKeyword = (folded: readonly string[], lex: Lexicon): RowKeyword | null =>
  lex.keywords.find((p) => phraseAt(folded, p, 2))?.kind ?? null;
