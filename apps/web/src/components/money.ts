import { amountToInputText, cleanAmountText, currencySymbol, formatAmount } from '@balance/core';
import { COMMON_CURRENCIES, CURRENCIES, currencyByCode, type CurrencySeed } from '@balance/schema';

// Money text and typed money for the screens (docs/05 "Money input"). The plain amount is core's.

export {
  amountToInputText,
  cleanAmountText,
  currencyPrefix,
  currencySymbol,
  formatAmount,
  MONEY_GAP,
} from '@balance/core';

/** "+£ 45.00" or "−£ 30.00" for a balance, with a real minus sign (U+2212); zero has no sign. */
export function formatSigned(minor: number, currency: string): string {
  const body = formatAmount(Math.abs(minor), currency);
  return minor > 0 ? `+${body}` : minor < 0 ? `\u2212${body}` : body;
}

/** "30.00" or "−30.00" for a column of amounts in one currency, which its heading or total names. */
export function formatPlain(minor: number, currency: string): string {
  return `${minor < 0 ? '\u2212' : ''}${amountToInputText(minor, currency)}`;
}

export function sharesSymbol(a: string, b: string): boolean {
  return a !== b && currencySymbol(a) === currencySymbol(b);
}

/** "€40.00 (£34.45)"; codes when both share a symbol, "AUD 40.00 (USD 26.10)". */
export function formatWithBase(
  amount: number,
  currency: string,
  baseAmount: number,
  baseCurrency: string,
): string {
  if (currency === baseCurrency) return formatAmount(amount, currency);
  const withCode = sharesSymbol(currency, baseCurrency);
  return `${formatAmount(amount, currency, { withCode })} (${formatAmount(baseAmount, baseCurrency, { withCode })})`;
}

const MARKS: Record<string, string> = { '-': '−', '*': '×', '/': '÷', ':': '÷' };

/**
 * Clean text typed or pasted into an amount field that takes sums (core `readSum`): "12,50 + 3*2"
 * gives "12.50+3×2". Each number is cleaned as in `cleanAmountText`; of two marks in a row the
 * last one counts, as on a calculator; a minus before the first number is its sign.
 */
export function cleanSumText(raw: string): string {
  const marked = raw.replace(/[-*/:]/g, (c) => MARKS[c] ?? c).replace(/[^0-9.,+−×÷]/g, '');
  const sign = /^[+×÷]*−/.test(marked) ? '-' : '';
  const body = marked.replace(/^[+−×÷]+/, '').replace(/[+−×÷]+(?=[+−×÷])/g, '');
  return (
    sign +
    body
      .split(/([+−×÷])/)
      .map((s) => (/[+−×÷]/.test(s) ? s : cleanAmountText(s)))
      .join('')
  );
}

export type CurrencyChoice = CurrencySeed;

/** Common currencies in display order. */
export const COMMON_CHOICES: readonly CurrencyChoice[] = COMMON_CURRENCIES.flatMap(
  (code) => currencyByCode(code) ?? [],
);

const COMMON_SET: ReadonlySet<string> = new Set(COMMON_CHOICES.map((c) => c.code));

export const OTHER_CHOICES: readonly CurrencyChoice[] = CURRENCIES.filter(
  (c) => !COMMON_SET.has(c.code),
);

/** Strip accents and case so "Peso" and "peso" and "pesó" match. */
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Lower is better. -1 means no match. */
function rank(choice: CurrencyChoice, query: string): number {
  const code = choice.code.toLowerCase();
  const name = fold(choice.name);
  if (code === query) return 0;
  if (code.startsWith(query)) return 1;
  if (name.startsWith(query) || name.split(/[\s-]+/).some((w) => w.startsWith(query))) return 2;
  if (name.includes(query)) return 3;
  return fold(choice.symbol) === query ? 4 : -1;
}

/**
 * Currencies that match a search by code, name, or symbol, best first (common ones first on a
 * tie). An empty search gives the common ones, then all others.
 */
export function searchCurrencies(search: string): {
  common: readonly CurrencyChoice[];
  others: readonly CurrencyChoice[];
  filtered: boolean;
} {
  const query = fold(search.trim());
  if (query === '') return { common: COMMON_CHOICES, others: OTHER_CHOICES, filtered: false };
  const common = (c: CurrencyChoice) => (COMMON_SET.has(c.code) ? 1 : 0);
  const hits = CURRENCIES.map((choice) => ({ choice, r: rank(choice, query) }))
    .filter((hit) => hit.r >= 0)
    .sort((a, b) => a.r - b.r || common(b.choice) - common(a.choice));
  return { common: [], others: hits.map((h) => h.choice), filtered: true };
}

/** "EUR Euro"; a code that is not in the list shows as the plain code. */
export function currencyLabel(code: string): string {
  const seed = currencyByCode(code);
  return seed === undefined ? code : `${seed.code} ${seed.name}`;
}

/** 1250 with 2 decimals gives "12.5". */
export function formatScaled(value: number, decimals: number): string {
  const digits = String(Math.abs(value)).padStart(decimals + 1, '0');
  const cut = digits.length - decimals;
  const fraction = digits.slice(cut).replace(/0+$/, '');
  const text = fraction === '' ? digits.slice(0, cut) : `${digits.slice(0, cut)}.${fraction}`;
  return value < 0 ? `-${text}` : text;
}
