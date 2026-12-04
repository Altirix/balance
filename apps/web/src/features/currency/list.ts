import { COMMON_CURRENCIES, CURRENCIES, currencyByCode, type CurrencySeed } from '@balance/schema';

/** One row of the currency picker. */
export type CurrencyChoice = CurrencySeed;

/** Common currencies in display order. */
export const COMMON_CHOICES: readonly CurrencyChoice[] = COMMON_CURRENCIES.flatMap((code) => {
  const seed = currencyByCode(code);
  return seed === undefined ? [] : [seed];
});

const COMMON_SET: ReadonlySet<string> = new Set(COMMON_CHOICES.map((c) => c.code));

/** Every other currency, by code. */
export const OTHER_CHOICES: readonly CurrencyChoice[] = CURRENCIES.filter(
  (c) => !COMMON_SET.has(c.code),
);

/** Strip accents and case so "Peso" and "peso" and "pesó" match. */
function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Lower is better. -1 means no match. */
function rank(choice: CurrencyChoice, query: string): number {
  const code = choice.code.toLowerCase();
  const name = fold(choice.name);
  if (code === query) return 0;
  if (code.startsWith(query)) return 1;
  if (name.startsWith(query) || name.split(/[\s-]+/).some((w) => w.startsWith(query))) return 2;
  if (name.includes(query)) return 3;
  if (fold(choice.symbol) === query) return 4;
  return -1;
}

/**
 * Currencies that match a search by code, name, or symbol. An empty search gives no filter:
 * the common ones first, then all others. A search gives one list, best match first.
 */
export function searchCurrencies(search: string): {
  common: readonly CurrencyChoice[];
  others: readonly CurrencyChoice[];
  filtered: boolean;
} {
  const query = fold(search.trim());
  if (query === '') return { common: COMMON_CHOICES, others: OTHER_CHOICES, filtered: false };
  const hits = CURRENCIES.flatMap((choice) => {
    const r = rank(choice, query);
    return r < 0 ? [] : [{ choice, r }];
  });
  hits.sort(
    (a, b) =>
      a.r - b.r ||
      (COMMON_SET.has(b.choice.code) ? 1 : 0) - (COMMON_SET.has(a.choice.code) ? 1 : 0),
  );
  return { common: [], others: hits.map((h) => h.choice), filtered: true };
}

/** "EUR Euro" for a list or a label. A code that is not in the list shows as the plain code. */
export function currencyLabel(code: string): string {
  const seed = currencyByCode(code);
  return seed === undefined ? code : `${seed.code} ${seed.name}`;
}
