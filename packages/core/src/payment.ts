import { keysOf } from './lookup';
import {
  MAX_PAYMENT_HANDLE_LENGTH,
  MAX_PAYMENT_LINK_NOTE_LENGTH,
  type PaymentProvider,
} from '@balance/schema';
import { isCurrencyCode } from './money/currency';
import { MONEY_MAX_ABS } from './money/limits';
import { money } from './money/money';
import { formatMoney } from './money/parse-format';

/*
 * Payment links and details (D22, F11). Every handle pattern is an allowlist that must match the
 * whole value, and nothing outside this table is ever put into a link.
 */

/** The checked parts a link is made of: `id` is the strictly encoded handle. */
interface LinkParts {
  readonly id: string;
  readonly decimal: string;
  readonly currency: string;
  readonly amount: number;
  readonly note: string;
}

export interface ProviderConfig {
  /** `link` opens an https page of the provider. `copy` shows details to copy. */
  readonly kind: 'link' | 'copy';
  readonly handlePattern: RegExp;
  /** ISO codes the provider takes, or null for any currency the app knows. */
  readonly currencies: readonly string[] | null;
  /** Every built URL starts with the https scheme and this host. */
  readonly host: string | null;
  /** The URL after the host, from checked parts only. */
  readonly path?: (parts: LinkParts) => string;
}

const withNote = (url: string, key: string, note: string) =>
  note === '' ? url : `${url}${url.includes('?') ? '&' : '?'}${key}=${encodeStrict(note)}`;

const PAYPAL_CURRENCIES =
  'AUD BRL CAD CHF CNY CZK DKK EUR GBP HKD HUF ILS JPY MXN MYR NOK NZD PHP PLN SEK SGD THB TWD USD';
const REVOLUT_CURRENCIES = 'AUD BGN CAD CHF CZK DKK EUR GBP HUF JPY NOK NZD PLN RON SEK USD';

/** Patterns are ASCII only, with fixed lengths, except free-text bank details. */
export const PROVIDERS: Readonly<Record<PaymentProvider, ProviderConfig>> = {
  monzo: {
    kind: 'link',
    handlePattern: /^[A-Za-z0-9][A-Za-z0-9_-]{1,39}$/,
    currencies: ['GBP'],
    host: 'monzo.me',
    path: (p) => withNote(`${p.id}/${encodeStrict(p.decimal)}`, 'd', p.note),
  },
  revolut: {
    kind: 'link',
    handlePattern: /^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$/,
    currencies: REVOLUT_CURRENCIES.split(' '),
    host: 'revolut.me',
    // Revolut takes the amount in minor units.
    path: (p) => `${p.id}?currency=${encodeStrict(p.currency)}&amount=${p.amount}`,
  },
  paypal: {
    kind: 'link',
    handlePattern: /^[A-Za-z0-9]{1,20}$/,
    currencies: PAYPAL_CURRENCIES.split(' '),
    host: 'www.paypal.me',
    path: (p) => `${p.id}/${encodeStrict(p.decimal + p.currency)}`,
  },
  venmo: {
    kind: 'link',
    handlePattern: /^[A-Za-z0-9][A-Za-z0-9_-]{3,29}$/,
    currencies: ['USD'],
    host: 'venmo.com',
    path: (p) => withNote(`${p.id}?txn=pay&amount=${encodeStrict(p.decimal)}`, 'note', p.note),
  },
  uk_bank: {
    kind: 'copy',
    // "00-00-00 00000000 Account name", made by ukBankValue.
    handlePattern: /^\d{2}-\d{2}-\d{2} \d{8} [\p{L}\p{N}][\p{L}\p{N} .,'&/()-]*$/u,
    currencies: ['GBP'],
    host: null,
  },
  iban: {
    kind: 'copy',
    handlePattern: /^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/,
    currencies: null,
    host: null,
  },
  bank: {
    kind: 'copy',
    // Letters, digits, spaces, and a few marks that bank details use. No line breaks.
    handlePattern: /^[\p{L}\p{N}][\p{L}\p{N} .,:/#()+-]*$/u,
    currencies: null,
    host: null,
  },
};

/** The providers in the order the app lists them. */
export const PROVIDER_ORDER = keysOf(PROVIDERS);

/** EPC069-12 field limits, and the longest IBAN the standard allows. */
const EPC_NAME_MAX = 70;
const EPC_REMITTANCE_MAX = 140;
const IBAN_MAX = 34;

export type HandleResult =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly reason: 'empty' | 'too_long' | 'invalid' };

/** True when the IBAN check digits are right (ISO 7064 mod 97-10). Needs a compact upper-case IBAN. */
export function ibanChecksumOk(iban: string): boolean {
  if (iban.length < 15 || iban.length > IBAN_MAX) return false;
  let remainder = 0;
  for (const ch of iban.slice(4) + iban.slice(0, 4)) {
    const code = ch.charCodeAt(0);
    // 0 to 9 stay as they are. A to Z become 10 to 35, two digits.
    if (code >= 48 && code <= 57) remainder = (remainder * 10 + (code - 48)) % 97;
    else if (code >= 65 && code <= 90) remainder = (remainder * 100 + (code - 55)) % 97;
    else return false;
  }
  return remainder === 1;
}

/**
 * Clean what a member typed and check it against the allowlist. A leading "@" is dropped (Venmo,
 * PayPal); an IBAN becomes compact and upper case. A pasted link is invalid, so a link never
 * comes from a user string.
 */
export function normalizeHandle(provider: PaymentProvider, raw: string): HandleResult {
  if (typeof raw !== 'string') return { ok: false, reason: 'invalid' };
  if (raw.length > MAX_PAYMENT_HANDLE_LENGTH * 2) return { ok: false, reason: 'too_long' };
  let value = raw.trim();
  if (provider === 'iban') value = value.replace(/ /g, '').toUpperCase();
  else if (provider === 'venmo' || provider === 'paypal') value = value.replace(/^@/, '');
  else if (provider === 'bank') value = value.replace(/ {2,}/g, ' ');
  // Made by ukBankValue; the pattern checks its form.
  else if (provider === 'uk_bank') value = value.replace(/\s+/g, ' ');
  if (value === '') return { ok: false, reason: 'empty' };
  if (value.length > MAX_PAYMENT_HANDLE_LENGTH) return { ok: false, reason: 'too_long' };
  if (!PROVIDERS[provider].handlePattern.test(value)) return { ok: false, reason: 'invalid' };
  if (provider === 'iban' && !ibanChecksumOk(value)) return { ok: false, reason: 'invalid' };
  return { ok: true, value };
}

/** Show an IBAN in groups of four. */
export function formatIban(iban: string): string {
  return iban.replace(/(.{4})(?=.)/g, '$1 ');
}

/** One line with no control characters, cut to `max` code points. */
function oneLine(text: string, max: number): string {
  const flat = text
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return [...flat].slice(0, max).join('');
}

/** Clean a link note: one line, cut to the limit. Empty means no note. */
export function cleanNote(note: string | undefined): string {
  return note === undefined ? '' : oneLine(note, MAX_PAYMENT_LINK_NOTE_LENGTH);
}

/** The text of an EPC QR code (SEPA credit transfer, EPC069-12 version 002, UTF-8). */
export function epcPayload(input: {
  name: string;
  iban: string;
  /** The euro amount as "12.50". */
  amountDecimal: string;
  remittance: string;
}): string {
  const name = oneLine(input.name, EPC_NAME_MAX);
  const remittance = oneLine(input.remittance, EPC_REMITTANCE_MAX);
  const fields = ['BCD', '002', '1', 'SCT', '', name, input.iban, `EUR${input.amountDecimal}`];
  return [...fields, '', '', remittance, ''].join('\n');
}

/** Percent-encode every byte except RFC 3986 unreserved characters (also `! ' ( ) *`). */
export function encodeStrict(text: string): string {
  // A lone surrogate (broken text) becomes U+FFFD, so encoding never throws.
  const wellFormed = text.replace(/[\uD800-\uDFFF]/gu, '�');
  return encodeURIComponent(wellFormed).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** True when the provider takes the currency. */
export function providerSupportsCurrency(provider: PaymentProvider, currency: string): boolean {
  const list = PROVIDERS[provider].currencies;
  return list === null ? isCurrencyCode(currency) : list.includes(currency);
}

/** Why no link was built. The screen turns each reason into a sentence. */
export type PaymentRefusal =
  'handle_invalid' | 'currency_not_supported' | 'currency_unknown' | 'amount_invalid';

export interface PaymentRequest {
  provider: PaymentProvider;
  /** The stored handle. It is checked again here. */
  handle: string;
  /** Positive integer in minor units of `currency`. */
  amount: number;
  currency: string;
  /** Free text for the payee, cleaned and cut here. */
  note?: string;
  /** Name of the payee, for the EPC payload. */
  payeeName?: string;
}

export type PaymentResult =
  | { readonly ok: true; readonly kind: 'link'; readonly provider: PaymentProvider; url: string }
  | {
      readonly ok: true;
      readonly kind: 'copy';
      readonly provider: PaymentProvider;
      readonly field: 'iban' | 'uk_bank' | 'details';
      /** The text to copy. An IBAN comes in groups of four. */
      readonly value: string;
      /** The EPC QR text for a euro transfer, else null. */
      readonly epc: string | null;
    }
  | { readonly ok: false; readonly provider: PaymentProvider; readonly reason: PaymentRefusal };

/**
 * The payment link or the details to copy for one handle (D22). Pure; never throws for bad input.
 * A URL is only made from a handle that passed the allowlist, from digits made by core, and from
 * strictly encoded text, and must start with the https scheme and the provider host.
 */
export function buildPayment(request: PaymentRequest): PaymentResult {
  const { provider, currency, amount } = request;
  const refuse = (reason: PaymentRefusal) => ({ ok: false, provider, reason }) as const;
  if (typeof currency !== 'string' || !isCurrencyCode(currency)) return refuse('currency_unknown');
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > MONEY_MAX_ABS) {
    return refuse('amount_invalid');
  }
  const handle = normalizeHandle(provider, request.handle);
  // A stored handle is already clean. A value that changes when cleaned again is refused.
  if (!handle.ok || handle.value !== request.handle) return refuse('handle_invalid');
  if (!providerSupportsCurrency(provider, currency)) return refuse('currency_not_supported');

  const decimal = formatMoney(money(amount, currency));
  const note = cleanNote(request.note);
  const { host, path } = PROVIDERS[provider];
  if (provider === 'bank' || provider === 'uk_bank') {
    const field = provider === 'bank' ? 'details' : 'uk_bank';
    return { ok: true, kind: 'copy', provider, field, value: handle.value, epc: null };
  }
  if (provider === 'iban') {
    const name = request.payeeName?.trim() ?? '';
    const epc =
      currency === 'EUR' && name !== ''
        ? epcPayload({ name, iban: handle.value, amountDecimal: decimal, remittance: note })
        : null;
    return {
      ok: true,
      kind: 'copy',
      provider,
      field: 'iban',
      value: formatIban(handle.value),
      epc,
    };
  }
  const id = encodeStrict(handle.value);
  const url = `https://${host}/${path?.({ id, decimal, currency, amount, note }) ?? ''}`;
  // Keep the promise of this file: https and the provider host only.
  if (!url.startsWith(`https://${host}/`) || /[\s\\"<>]/.test(url)) return refuse('handle_invalid');
  return { ok: true, kind: 'link', provider, url };
}

export interface PayeeHandle {
  provider: PaymentProvider;
  value: string;
}

/** One result for each stored handle of the payee. */
export function paymentOptions(
  handles: readonly PayeeHandle[],
  request: Omit<PaymentRequest, 'provider' | 'handle'>,
): PaymentResult[] {
  return handles.map((h) => buildPayment({ ...request, provider: h.provider, handle: h.value }));
}
