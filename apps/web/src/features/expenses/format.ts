import { formatMoney } from '@balance/core';

const symbolCache = new Map<string, string>();

/** Symbol of a currency ("£"), or the code with a space ("CHF ") when the locale has no symbol. */
function currencyPrefix(currency: string): string {
  const cached = symbolCache.get(currency);
  if (cached !== undefined) return cached;
  let prefix = `${currency} `;
  try {
    const parts = new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency,
      currencyDisplay: 'narrowSymbol',
    }).formatToParts(0);
    const symbol = parts.find((p) => p.type === 'currency')?.value;
    if (symbol !== undefined && symbol !== currency) prefix = symbol;
  } catch {
    // An unknown code keeps the code as prefix.
  }
  symbolCache.set(currency, prefix);
  return prefix;
}

/**
 * Show minor units for a person: "£1,250.00". Uses core `formatMoney` for the digits, so there
 * is no floating point. A negative amount shows a leading minus.
 */
export function formatAmount(amount: number, currency: string): string {
  const canonical = formatMoney({ amount, currency });
  const negative = canonical.startsWith('-');
  const body = negative ? canonical.slice(1) : canonical;
  const [whole = '0', fraction] = body.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${currencyPrefix(currency)}${grouped}${fraction === undefined ? '' : `.${fraction}`}`;
}

/** Plain decimal text of minor units for an input field: 1250 GBP gives "12.50". */
export function amountToInputText(amount: number, currency: string): string {
  return formatMoney({ amount: Math.abs(amount), currency });
}

/** Show a deduction such as a receipt discount: "-£5.00". */
export function formatDeduction(amount: number, currency: string): string {
  return `-${formatAmount(amount, currency)}`;
}
