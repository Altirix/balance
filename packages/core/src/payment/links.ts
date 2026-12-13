import { MAX_PAYMENT_LINK_NOTE_LENGTH, type PaymentProvider } from '@balance/schema';
import { isCurrencyCode } from '../money/currency';
import { MONEY_MAX_ABS } from '../money/limits';
import { formatMoney } from '../money/parse-format';
import { money } from '../money/money';
import { PROVIDERS } from './config';
import { epcPayload } from './epc';
import { formatIban, normalizeHandle } from './handle';

/** Why no link was built. The screen turns each reason into a sentence. */
export type PaymentRefusal =
  'handle_invalid' | 'currency_not_supported' | 'currency_unknown' | 'amount_invalid';

export interface PaymentRequest {
  provider: PaymentProvider;
  /** The stored handle. It is checked again here. */
  handle: string;
  /** Positive integer in minor units of `currency`. */
  amount: number;
  /** ISO 4217 code. */
  currency: string;
  /** Free text for the payee. Cleaned and cut here. Optional. */
  note?: string;
  /** Name of the payee, for the EPC payload. Optional. */
  payeeName?: string;
}

/** A link the member can open. `url` always starts with the https scheme and the provider host. */
export interface PaymentLink {
  readonly ok: true;
  readonly kind: 'link';
  readonly provider: PaymentProvider;
  readonly url: string;
}

/** Details the member copies. `epc` is the EPC QR text for a euro transfer, else null. */
export interface PaymentCopy {
  readonly ok: true;
  readonly kind: 'copy';
  readonly provider: PaymentProvider;
  /** What `value` is. */
  readonly field: 'iban' | 'details';
  /** The text to copy. An IBAN comes in groups of four. */
  readonly value: string;
  readonly epc: string | null;
}

export interface PaymentNotSupported {
  readonly ok: false;
  readonly provider: PaymentProvider;
  readonly reason: PaymentRefusal;
}

export type PaymentResult = PaymentLink | PaymentCopy | PaymentNotSupported;

/** Replace a lone surrogate (broken text) with U+FFFD, so encoding never throws. */
function wellFormed(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    out += ch.length === 1 && code >= 0xd800 && code <= 0xdfff ? String.fromCharCode(0xfffd) : ch;
  }
  return out;
}

/** Percent-encode every byte except RFC 3986 unreserved characters (also `! ' ( ) *`). */
export function encodeStrict(text: string): string {
  return encodeURIComponent(wellFormed(text)).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** Clean a note: one line, no control characters, cut to the limit. Empty means no note. */
export function cleanNote(note: string | undefined): string {
  if (note === undefined) return '';
  const flat = note
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return [...flat].slice(0, MAX_PAYMENT_LINK_NOTE_LENGTH).join('');
}

function isAmount(amount: number): boolean {
  return Number.isSafeInteger(amount) && amount > 0 && amount <= MONEY_MAX_ABS;
}

/** Keep the promise of the module: https and the provider host only. */
function safeUrl(url: string, host: string): string | null {
  return url.startsWith(`https://${host}/`) && !/[\s\\"<>]/.test(url) ? url : null;
}

function refuse(provider: PaymentProvider, reason: PaymentRefusal): PaymentNotSupported {
  return { ok: false, provider, reason };
}

/** True when the provider takes the currency (the table in `config.ts`). */
export function providerSupportsCurrency(provider: PaymentProvider, currency: string): boolean {
  const list = PROVIDERS[provider].currencies;
  return list === null ? isCurrencyCode(currency) : list.includes(currency);
}

/** Copy details: bank details as stored, or a formatted IBAN with an EPC payload for EUR. */
function copyDetails(
  request: PaymentRequest,
  currency: string,
  value: string,
  decimal: string,
  note: string,
): PaymentResult {
  const { provider } = request;
  if (provider === 'bank') {
    return { ok: true, kind: 'copy', provider, field: 'details', value, epc: null };
  }
  const name = request.payeeName?.trim() ?? '';
  const epc =
    currency === 'EUR' && name !== ''
      ? epcPayload({ name, iban: value, amountDecimal: decimal, remittance: note })
      : null;
  return { ok: true, kind: 'copy', provider, field: 'iban', value: formatIban(value), epc };
}

/** The parts of a payment link, each already checked or made by core. */
interface LinkParts {
  readonly provider: PaymentProvider;
  readonly host: string;
  /** The handle, strictly encoded. */
  readonly id: string;
  readonly decimal: string;
  readonly currency: string;
  readonly amount: number;
  readonly note: string;
}

/** The unchecked link URL of a link provider; null for a provider without a link. */
function linkUrl(parts: LinkParts): string | null {
  const { host, id, decimal, currency, note } = parts;
  switch (parts.provider) {
    case 'monzo': {
      const url = `https://${host}/${id}/${encodeStrict(decimal)}`;
      return note === '' ? url : `${url}?d=${encodeStrict(note)}`;
    }
    case 'revolut':
      // The amount is in minor units, as the Revolut payment link takes it.
      return `https://${host}/${id}?currency=${encodeStrict(currency)}&amount=${parts.amount}`;
    case 'paypal':
      return `https://${host}/${id}/${encodeStrict(decimal + currency)}`;
    case 'venmo': {
      const url = `https://${host}/${id}?txn=pay&amount=${encodeStrict(decimal)}`;
      return note === '' ? url : `${url}&note=${encodeStrict(note)}`;
    }
    default:
      return null;
  }
}

/**
 * Build the payment link or the copy details for one handle (D22). Pure. Never throws for bad
 * input: it returns a reason. A URL is only made from a handle that passed the provider pattern,
 * from digits made by core, and from strictly encoded text.
 */
export function buildPayment(request: PaymentRequest): PaymentResult {
  const { provider, currency } = request;
  const config = PROVIDERS[provider];
  if (typeof currency !== 'string' || !isCurrencyCode(currency))
    return refuse(provider, 'currency_unknown');
  if (typeof request.amount !== 'number' || !isAmount(request.amount))
    return refuse(provider, 'amount_invalid');
  const handle = normalizeHandle(provider, request.handle);
  // A stored handle is already clean. A value that changes when cleaned again is refused.
  if (!handle.ok || handle.value !== request.handle) return refuse(provider, 'handle_invalid');
  if (!providerSupportsCurrency(provider, currency))
    return refuse(provider, 'currency_not_supported');

  const decimal = formatMoney(money(request.amount, currency));
  const note = cleanNote(request.note);
  const id = encodeStrict(handle.value);

  if (config.kind === 'copy') return copyDetails(request, currency, handle.value, decimal, note);
  const host = config.host as string;
  const url = linkUrl({ provider, host, id, decimal, currency, amount: request.amount, note });
  if (url === null) return refuse(provider, 'handle_invalid');
  const safe = safeUrl(url, host);
  return safe === null
    ? refuse(provider, 'handle_invalid')
    : { ok: true, kind: 'link', provider, url: safe };
}

export interface PayeeHandle {
  provider: PaymentProvider;
  value: string;
}

/** One result for each stored handle of the payee, in the order the app lists the providers. */
export function paymentOptions(
  handles: readonly PayeeHandle[],
  request: Omit<PaymentRequest, 'provider' | 'handle'>,
): PaymentResult[] {
  return handles.map((h) => buildPayment({ ...request, provider: h.provider, handle: h.value }));
}
