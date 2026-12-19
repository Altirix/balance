import { COMMON_CURRENCIES, CURRENCIES, currencyByCode, type CurrencySeed } from '@balance/schema';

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
