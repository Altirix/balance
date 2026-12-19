import { PaymentProvider } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { PROVIDER_ORDER, PROVIDERS, buildPayment, paymentOptions } from '../../src/index';
import { HOSTILE_HANDLES, LINK_FIXTURES, UNSUPPORTED } from './fixtures';

describe('link contract per provider', () => {
  it.each(LINK_FIXTURES.map((f) => [f.name, f] as const))('%s', (_name, f) => {
    const result = buildPayment({
      provider: f.provider,
      handle: f.handle,
      amount: f.amount,
      currency: f.currency,
      ...(f.note === undefined ? {} : { note: f.note }),
    });
    expect(result).toEqual({ ok: true, kind: 'link', provider: f.provider, url: f.url });
  });

  it('every link parses as https on the provider host with no credentials', () => {
    for (const f of LINK_FIXTURES) {
      const result = buildPayment({
        provider: f.provider,
        handle: f.handle,
        amount: f.amount,
        currency: f.currency,
        ...(f.note === undefined ? {} : { note: f.note }),
      });
      if (!result.ok || result.kind !== 'link') throw new Error(f.name);
      const url = new URL(result.url);
      expect(url.protocol).toBe('https:');
      expect(url.host).toBe(PROVIDERS[f.provider].host);
      expect(url.username).toBe('');
      expect(url.password).toBe('');
      expect(url.hash).toBe('');
    }
  });

  it('covers every provider in the schema and in the display order', () => {
    expect([...PROVIDER_ORDER].sort()).toEqual([...PaymentProvider.options].sort());
    expect(Object.keys(PROVIDERS).sort()).toEqual([...PaymentProvider.options].sort());
    const linkProviders = LINK_FIXTURES.map((f) => f.provider);
    const withLinks = Object.entries(PROVIDERS).filter(([, config]) => config.kind === 'link');
    for (const [provider] of withLinks) expect(linkProviders).toContain(provider);
  });
});

describe('currency table', () => {
  it.each(UNSUPPORTED)('%s does not take %s', (provider, currency) => {
    const handle = { monzo: 'annalee', venmo: 'annalee', paypal: 'annalee', revolut: 'annalee' }[
      provider as 'monzo'
    ];
    expect(buildPayment({ provider, handle, amount: 1000, currency })).toEqual({
      ok: false,
      provider,
      reason: 'currency_not_supported',
    });
  });

  it('refuses an unknown currency code', () => {
    expect(
      buildPayment({ provider: 'paypal', handle: 'annalee', amount: 100, currency: 'ZZZ' }),
    ).toMatchObject({ ok: false, reason: 'currency_unknown' });
    expect(
      buildPayment({ provider: 'paypal', handle: 'annalee', amount: 100, currency: 'gbp' }),
    ).toMatchObject({ ok: false, reason: 'currency_unknown' });
  });
});

describe('amounts', () => {
  const bad = [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, 10_000_000_000_000];
  it.each(bad)('refuses the amount %s', (amount) => {
    expect(
      buildPayment({ provider: 'paypal', handle: 'annalee', amount, currency: 'GBP' }),
    ).toEqual({ ok: false, provider: 'paypal', reason: 'amount_invalid' });
  });

  it('zero, two, and three decimal currencies reach the copy text with the right digits', () => {
    const iban = 'DE89370400440532013000';
    const r = (currency: string, amount: number) =>
      buildPayment({ provider: 'iban', handle: iban, amount, currency, payeeName: 'Ana' });
    expect(r('EUR', 1)).toMatchObject({ ok: true, epc: expect.stringContaining('\nEUR0.01\n') });
    expect(r('JPY', 1500)).toMatchObject({ ok: true, epc: null });
    expect(r('KWD', 1234)).toMatchObject({ ok: true, epc: null });
  });

  it('formats paypal amounts by currency exponent', () => {
    const p = (amount: number, currency: string) =>
      buildPayment({ provider: 'paypal', handle: 'annalee', amount, currency });
    expect(p(1, 'JPY')).toMatchObject({ url: 'https://www.paypal.me/annalee/1JPY' });
    expect(p(1, 'GBP')).toMatchObject({ url: 'https://www.paypal.me/annalee/0.01GBP' });
    expect(p(9_999_999_999_999, 'GBP')).toMatchObject({
      url: 'https://www.paypal.me/annalee/99999999999.99GBP',
    });
  });
});

describe('hostile handles', () => {
  const linkProviders = PROVIDER_ORDER.filter((p) => PROVIDERS[p].kind === 'link');
  for (const provider of PROVIDER_ORDER) {
    it(`${provider} refuses every hostile handle`, () => {
      const currency = { monzo: 'GBP', venmo: 'USD' }[provider as 'monzo'] ?? 'EUR';
      for (const handle of HOSTILE_HANDLES) {
        const result = buildPayment({ provider, handle, amount: 1000, currency });
        // The bank field is free text on purpose. It may hold a name with letters.
        if (provider === 'bank' && /^[\p{L}\p{N}][\p{L}\p{N} .,:/#()+-]*$/u.test(handle)) continue;
        expect(result, JSON.stringify(handle)).toMatchObject({ ok: false });
      }
    });
  }

  it('refuses a handle that is not in its stored form', () => {
    expect(
      buildPayment({ provider: 'venmo', handle: '@annalee', amount: 100, currency: 'USD' }),
    ).toMatchObject({ ok: false, reason: 'handle_invalid' });
    expect(
      buildPayment({ provider: 'iban', handle: 'de89 3704', amount: 100, currency: 'EUR' }),
    ).toMatchObject({ ok: false, reason: 'handle_invalid' });
  });

  it('a hostile note is encoded or cut, never trusted', () => {
    const note = '‮&d=evil\r\nHost: x#\u0000<script>';
    for (const provider of linkProviders) {
      const currency = { monzo: 'GBP', venmo: 'USD' }[provider as 'monzo'] ?? 'EUR';
      const result = buildPayment({ provider, handle: 'annalee', amount: 100, currency, note });
      if (!result.ok || result.kind !== 'link') throw new Error(provider);
      expect(result.url).toMatch(/^[A-Za-z0-9._~:/?&=%-]+$/);
      const url = new URL(result.url);
      expect(url.hash).toBe('');
      expect(url.searchParams.get('d') ?? url.searchParams.get('note') ?? '').not.toContain('\n');
    }
  });

  it('a note with a broken surrogate pair does not throw', () => {
    const note = `a${String.fromCharCode(0xd800)}b`;
    const result = buildPayment({
      provider: 'venmo',
      handle: 'annalee',
      amount: 100,
      currency: 'USD',
      note,
    });
    expect(result).toMatchObject({ ok: true, kind: 'link' });
    expect(result.ok && result.kind === 'link' ? result.url : '').toContain('note=a%EF%BF%BDb');
  });

  it('a note is cut to the limit in characters', () => {
    const result = buildPayment({
      provider: 'venmo',
      handle: 'annalee',
      amount: 100,
      currency: 'USD',
      note: 'é'.repeat(500),
    });
    if (!result.ok || result.kind !== 'link') throw new Error('no link');
    expect(new URL(result.url).searchParams.get('note')).toBe('é'.repeat(60));
  });
});

describe('paymentOptions', () => {
  it('gives one result for each stored handle, in order', () => {
    const results = paymentOptions(
      [
        { provider: 'monzo', value: 'annalee' },
        { provider: 'venmo', value: 'annalee' },
        { provider: 'iban', value: 'GB29NWBK60161331926819' },
      ],
      { amount: 1000, currency: 'GBP' },
    );
    expect(results.map((r) => [r.provider, r.ok])).toEqual([
      ['monzo', true],
      ['venmo', false],
      ['iban', true],
    ]);
  });
});
