import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  PROVIDER_ORDER,
  PROVIDERS,
  buildPayment,
  cleanNote,
  currencyExponent,
  encodeStrict,
  formatMoney,
  money,
  normalizeHandle,
  CURRENCY_EXPONENTS,
} from '../../src/index';
import { fcParams } from '../support/fc-config';

/** What a round trip gives for text with lone surrogates: U+FFFD in their place. */
function encodeStrictRoundTrip(text: string): string {
  return [...text]
    .map((ch) => (ch.length === 1 && /[\ud800-\udfff]/.test(ch) ? String.fromCharCode(0xfffd) : ch))
    .join('');
}

const anyText = fc.oneof(
  fc.string({ maxLength: 60 }),
  fc.string({ unit: 'binary', maxLength: 60 }),
);
const currencies = fc.constantFrom(...Object.keys(CURRENCY_EXPONENTS));
const amounts = fc.integer({ min: 1, max: 9_999_999_999_999 });

describe('properties', () => {
  it('a link is built only from a clean handle, and then stays on https and the host', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...PROVIDER_ORDER),
        anyText,
        anyText,
        amounts,
        currencies,
        (provider, handle, note, amount, currency) => {
          const result = buildPayment({ provider, handle, amount, currency, note });
          if (!result.ok || result.kind !== 'link') return;
          const host = PROVIDERS[provider].host as string;
          const url = new URL(result.url);
          expect(url.protocol).toBe('https:');
          expect(url.host).toBe(host);
          expect(url.username + url.password + url.hash).toBe('');
          expect(url.port).toBe('');
          expect(result.url).toMatch(/^[A-Za-z0-9._~:/?&=%-]+$/);
          const path = url.pathname.split('/');
          expect(decodeURIComponent(path[1] as string)).toBe(handle);
          expect(normalizeHandle(provider, handle)).toEqual({ ok: true, value: handle });
        },
      ),
      fcParams(),
    );
  });

  it('a handle that matches the pattern always makes a link in a supported currency', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Za-z0-9]{1,20}$/), amounts, (handle, amount) => {
        const result = buildPayment({ provider: 'paypal', handle, amount, currency: 'EUR' });
        expect(result).toMatchObject({ ok: true, kind: 'link' });
      }),
      fcParams(),
    );
  });

  it('the amount in the link is the amount in minor units, for any exponent', () => {
    fc.assert(
      fc.property(amounts, currencies, (amount, currency) => {
        const result = buildPayment({ provider: 'paypal', handle: 'annalee', amount, currency });
        if (!result.ok || result.kind !== 'link') return;
        const tail = decodeURIComponent(new URL(result.url).pathname.split('/')[2] as string);
        expect(tail).toBe(formatMoney(money(amount, currency)) + currency);
        const digits = tail.slice(0, -3).replace('.', '');
        expect(BigInt(digits)).toBe(BigInt(amount));
        const exponent = currencyExponent(currency);
        expect(tail.slice(0, -3).split('.')[1]?.length ?? 0).toBe(exponent);

        const revolut = buildPayment({ provider: 'revolut', handle: 'annalee', amount, currency });
        if (!revolut.ok || revolut.kind !== 'link') return;
        expect(new URL(revolut.url).searchParams.get('amount')).toBe(String(amount));
      }),
      fcParams(),
    );
  });

  it('never throws, whatever the input', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...PROVIDER_ORDER),
        fc.anything(),
        fc.anything(),
        fc.anything(),
        (provider, handle, amount, currency) => {
          buildPayment({ provider, handle, amount, currency } as never);
        },
      ),
      fcParams(),
    );
  });

  it('encodeStrict leaves only unreserved characters and round trips', () => {
    fc.assert(
      fc.property(anyText, (text) => {
        const encoded = encodeStrict(text);
        expect(encoded).toMatch(/^[A-Za-z0-9._~%-]*$/);
        expect(decodeURIComponent(encoded)).toBe(encodeStrictRoundTrip(text));
      }),
      fcParams(),
    );
  });

  it('cleanNote is one line without control characters and within the limit', () => {
    fc.assert(
      fc.property(anyText, (text) => {
        const note = cleanNote(text);
        expect(note).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
        expect([...note].length).toBeLessThanOrEqual(60);
        expect(note).toBe(note.trim());
      }),
      fcParams(),
    );
  });

  it('is pure: the same request gives the same result', () => {
    expect(
      buildPayment({ provider: 'monzo', handle: 'annalee', amount: 100, currency: 'GBP' }),
    ).toEqual(buildPayment({ provider: 'monzo', handle: 'annalee', amount: 100, currency: 'GBP' }));
  });
});
