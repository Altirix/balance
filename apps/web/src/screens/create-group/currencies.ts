import { currencyByCode } from '@balance/schema';
import { COMMON_CHOICES, OTHER_CHOICES } from '../../features/currency/list';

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
      if (code !== undefined && currencyByCode(code) !== undefined) return code;
    }
  } catch {
    // An odd locale tag. Use the fallback.
  }
  return 'USD';
}

interface CurrencyOption {
  code: string;
  label: string;
}

/** "EUR Euro". The list gives every code a name. */
function option(choice: { code: string; name: string }): CurrencyOption {
  return { code: choice.code, label: `${choice.code} ${choice.name}` };
}

interface CurrencyOptions {
  common: CurrencyOption[];
  others: CurrencyOption[];
  /** "EUR Euro" by code. */
  labels: Map<string, string>;
}

let currencies: CurrencyOptions | null = null;

/**
 * Common currencies first, then all others in code order. The same list as the expense form. Made
 * once: the form asks on every render.
 */
export function currencyOptions(): CurrencyOptions {
  if (currencies !== null) return currencies;
  const common = COMMON_CHOICES.map(option);
  const others = OTHER_CHOICES.map(option);
  const labels = new Map([...common, ...others].map((c) => [c.code, c.label]));
  currencies = { common, others, labels };
  return currencies;
}

const zoneLists = new Map<string, string[]>();

/** IANA time zones the browser knows, with the device zone always present. Made once a zone. */
export function timeZoneOptions(deviceZone: string): string[] {
  const known = zoneLists.get(deviceZone);
  if (known !== undefined) return known;
  let zones: string[];
  try {
    zones = Intl.supportedValuesOf('timeZone');
  } catch {
    zones = [];
  }
  const list = zones.includes(deviceZone) ? zones : [deviceZone, ...zones];
  zoneLists.set(deviceZone, list);
  return list;
}
