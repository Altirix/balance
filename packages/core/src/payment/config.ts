import { MAX_PAYMENT_HANDLE_LENGTH, type PaymentProvider } from '@balance/schema';

/**
 * Provider table for payment links (D22, F11). Every pattern is an allowlist: it names the
 * characters a handle may hold and must match the whole value. Nothing outside the table is ever
 * put into a link. `currencies` is the list of ISO codes the provider can take, or null for
 * "any currency the app knows".
 */
export interface ProviderConfig {
  /** `link` opens an https page of the provider. `copy` shows details to copy. */
  readonly kind: 'link' | 'copy';
  /** Allowlist pattern for the stored handle (after `normalizeHandle`). */
  readonly handlePattern: RegExp;
  /** Currencies the provider takes, or null for any known currency. */
  readonly currencies: readonly string[] | null;
  /** Host of the link. Every built URL must start with the https scheme and this host. */
  readonly host: string | null;
  /** True when the provider link can carry a note. */
  readonly note: boolean;
}

const PAYPAL_CURRENCIES = [
  'AUD',
  'BRL',
  'CAD',
  'CHF',
  'CNY',
  'CZK',
  'DKK',
  'EUR',
  'GBP',
  'HKD',
  'HUF',
  'ILS',
  'JPY',
  'MXN',
  'MYR',
  'NOK',
  'NZD',
  'PHP',
  'PLN',
  'SEK',
  'SGD',
  'THB',
  'TWD',
  'USD',
] as const;

const REVOLUT_CURRENCIES = [
  'AUD',
  'BGN',
  'CAD',
  'CHF',
  'CZK',
  'DKK',
  'EUR',
  'GBP',
  'HUF',
  'JPY',
  'NOK',
  'NZD',
  'PLN',
  'RON',
  'SEK',
  'USD',
] as const;

/** The table. Patterns are ASCII only, with fixed lengths. */
export const PROVIDERS: Readonly<Record<PaymentProvider, ProviderConfig>> = {
  monzo: {
    kind: 'link',
    handlePattern: /^[A-Za-z0-9][A-Za-z0-9_-]{1,39}$/,
    currencies: ['GBP'],
    host: 'monzo.me',
    note: true,
  },
  revolut: {
    kind: 'link',
    handlePattern: /^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$/,
    currencies: REVOLUT_CURRENCIES,
    host: 'revolut.me',
    note: false,
  },
  paypal: {
    kind: 'link',
    handlePattern: /^[A-Za-z0-9]{1,20}$/,
    currencies: PAYPAL_CURRENCIES,
    host: 'www.paypal.me',
    note: false,
  },
  venmo: {
    kind: 'link',
    handlePattern: /^[A-Za-z0-9][A-Za-z0-9_-]{3,29}$/,
    currencies: ['USD'],
    host: 'venmo.com',
    note: true,
  },
  iban: {
    kind: 'copy',
    handlePattern: /^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/,
    currencies: null,
    host: null,
    note: false,
  },
  bank: {
    kind: 'copy',
    // Letters, digits, spaces, and a few marks that bank details use. No line breaks.
    handlePattern: /^[\p{L}\p{N}][\p{L}\p{N} .,:/#()+-]*$/u,
    currencies: null,
    host: null,
    note: false,
  },
};

/** The providers in the order the app lists them. */
export const PROVIDER_ORDER: readonly PaymentProvider[] = [
  'monzo',
  'revolut',
  'paypal',
  'venmo',
  'iban',
  'bank',
];

/** Largest length of a handle. The schema owns the number. */
export const HANDLE_MAX_LENGTH = MAX_PAYMENT_HANDLE_LENGTH;

/** Largest length of the payee name in an EPC payload (EPC069-12). */
export const EPC_NAME_MAX_LENGTH = 70;

/** Largest length of the remittance text in an EPC payload (EPC069-12). */
export const EPC_REMITTANCE_MAX_LENGTH = 140;

/** Longest IBAN (Malta has 31, the standard allows 34). */
export const IBAN_MAX_LENGTH = 34;
