import type { PaymentProvider } from '@balance/schema';
import { HANDLE_MAX_LENGTH, IBAN_MAX_LENGTH, PROVIDERS } from './config';

export type HandleResult =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly reason: 'empty' | 'too_long' | 'invalid' };

/** True when the IBAN check digits are right (ISO 7064 mod 97-10). Needs a compact upper-case IBAN. */
export function ibanChecksumOk(iban: string): boolean {
  if (iban.length < 15 || iban.length > IBAN_MAX_LENGTH) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const code = ch.charCodeAt(0);
    // 0 to 9 stay as they are. A to Z become 10 to 35, two digits.
    if (code >= 48 && code <= 57) remainder = (remainder * 10 + (code - 48)) % 97;
    else if (code >= 65 && code <= 90) remainder = (remainder * 100 + (code - 55)) % 97;
    else return false;
  }
  return remainder === 1;
}

/**
 * Clean what a member typed and check it against the provider allowlist. The stored value is the
 * returned `value`: a leading "@" is dropped (Venmo, PayPal), an IBAN is compact and upper case.
 * Handles only. A pasted link is invalid, so a link never comes from a user string.
 */
export function normalizeHandle(provider: PaymentProvider, raw: string): HandleResult {
  if (typeof raw !== 'string') return { ok: false, reason: 'invalid' };
  if (raw.length > HANDLE_MAX_LENGTH * 2) return { ok: false, reason: 'too_long' };
  let value = raw.trim();
  if (provider === 'iban') value = value.replace(/ /g, '').toUpperCase();
  else if (provider === 'venmo' || provider === 'paypal') value = value.replace(/^@/, '');
  else if (provider === 'bank') value = value.replace(/ {2,}/g, ' ');
  if (value === '') return { ok: false, reason: 'empty' };
  if (value.length > HANDLE_MAX_LENGTH) return { ok: false, reason: 'too_long' };
  if (!PROVIDERS[provider].handlePattern.test(value)) return { ok: false, reason: 'invalid' };
  if (provider === 'iban' && !ibanChecksumOk(value)) return { ok: false, reason: 'invalid' };
  return { ok: true, value };
}

/** Show an IBAN in groups of four. */
export function formatIban(iban: string): string {
  return iban.replace(/(.{4})(?=.)/g, '$1 ');
}
