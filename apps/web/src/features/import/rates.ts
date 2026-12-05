import { chooseDraftRate } from '../expenses/rate-draft';
import { rateTextForCore } from '../currency/rate-text';
import { RATE_CHECK_DATE } from './constants';

/** What the rate step knows about the text of one currency. */
export type RateCheck =
  | { readonly status: 'empty' }
  | { readonly status: 'ok'; readonly rate: string }
  | { readonly status: 'invalid'; readonly code: string };

/**
 * Checks the typed rate of one currency with the same code as the own-rate field of an expense
 * (`chooseDraftRate` with a manual rate): the text is cleaned like that field does, and core
 * `parseRate` judges it. The rate cache is not used, because an import has no provider rate for
 * past dates (04 Algorithms section 10.5).
 */
export function checkRate(text: string, currency: string, baseCurrency: string): RateCheck {
  const manual = rateTextForCore(text);
  if (manual === '') return { status: 'empty' };
  const choice = chooseDraftRate({
    // The cache is not read when a manual rate is given.
    table: { pivot: 'EUR', days: {} },
    date: RATE_CHECK_DATE,
    currency,
    baseCurrency,
    manual,
  });
  if (choice.status === 'ready') return { status: 'ok', rate: choice.rate };
  if (choice.status === 'manual-invalid') return { status: 'invalid', code: choice.code };
  return { status: 'empty' };
}

/** The rates the plan takes: canonical text for each needed currency, or null while one is not usable. */
export function usableRates(
  needed: readonly string[],
  typed: Readonly<Record<string, string>>,
  baseCurrency: string,
): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const code of needed) {
    const check = checkRate(typed[code] ?? '', code, baseCurrency);
    if (check.status !== 'ok') return null;
    out[code] = check.rate;
  }
  return out;
}
