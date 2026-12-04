import { currencyCodes, isCurrencyCode } from '@balance/core';

/** Shown first in the currency list. Codes missing from the core table are dropped. */
const COMMON = [
  'USD',
  'EUR',
  'GBP',
  'CAD',
  'AUD',
  'NZD',
  'CHF',
  'JPY',
  'CNY',
  'INR',
  'MXN',
  'BRL',
  'SEK',
  'NOK',
  'DKK',
  'PLN',
].filter(isCurrencyCode);

/** Euro area countries. */
const EURO_REGIONS = new Set([
  'AT',
  'BE',
  'HR',
  'CY',
  'EE',
  'FI',
  'FR',
  'DE',
  'GR',
  'IE',
  'IT',
  'LV',
  'LT',
  'LU',
  'MT',
  'NL',
  'PT',
  'SK',
  'SI',
  'ES',
]);

const REGION_CURRENCY: Readonly<Record<string, string>> = {
  US: 'USD',
  GB: 'GBP',
  CA: 'CAD',
  AU: 'AUD',
  NZ: 'NZD',
  CH: 'CHF',
  JP: 'JPY',
  CN: 'CNY',
  IN: 'INR',
  MX: 'MXN',
  BR: 'BRL',
  SE: 'SEK',
  NO: 'NOK',
  DK: 'DKK',
  PL: 'PLN',
};

/** Currency for the device locale (for example `en-GB` gives GBP). Falls back to USD. */
export function defaultCurrency(locale: string = navigator.language): string {
  try {
    const region = new Intl.Locale(locale).maximize().region;
    if (region !== undefined) {
      if (EURO_REGIONS.has(region)) return 'EUR';
      const code = REGION_CURRENCY[region];
      if (code !== undefined && isCurrencyCode(code)) return code;
    }
  } catch {
    // An odd locale tag. Use the fallback.
  }
  return 'USD';
}

export interface CurrencyOption {
  code: string;
  label: string;
}

function labelFor(code: string, names: Intl.DisplayNames | undefined): string {
  const name = names?.of(code);
  return name && name !== code ? `${code} ${name}` : code;
}

/** Common currencies first, then all others in code order. */
export function currencyOptions(): { common: CurrencyOption[]; others: CurrencyOption[] } {
  let names: Intl.DisplayNames | undefined;
  try {
    names = new Intl.DisplayNames(['en'], { type: 'currency' });
  } catch {
    names = undefined;
  }
  const common = new Set<string>(COMMON);
  const option = (code: string): CurrencyOption => ({ code, label: labelFor(code, names) });
  return {
    common: COMMON.map(option),
    others: currencyCodes()
      .filter((c) => !common.has(c))
      .map(option),
  };
}

/** IANA time zones the browser knows, with the device zone always present. */
export function timeZoneOptions(deviceZone: string): string[] {
  let zones: string[];
  try {
    zones = Intl.supportedValuesOf('timeZone');
  } catch {
    zones = [];
  }
  return zones.includes(deviceZone) ? zones : [deviceZone, ...zones];
}
