import { describe, expect, it } from 'vitest';
import {
  buildPayment,
  epcPayload,
  formatIban,
  ibanChecksumOk,
  normalizeHandle,
} from '../../src/index';
import { IBANS_BAD, IBANS_OK } from './fixtures';

describe('normalizeHandle', () => {
  it('drops a leading @ for venmo and paypal', () => {
    expect(normalizeHandle('venmo', ' @anna-lee ')).toEqual({ ok: true, value: 'anna-lee' });
    expect(normalizeHandle('paypal', '@AnnaLee')).toEqual({ ok: true, value: 'AnnaLee' });
  });

  it('makes an IBAN compact and upper case', () => {
    expect(normalizeHandle('iban', 'gb29 nwbk 6016 1331 9268 19')).toEqual({
      ok: true,
      value: 'GB29NWBK60161331926819',
    });
  });

  it('rejects a pasted link for every link provider', () => {
    for (const provider of ['monzo', 'revolut', 'paypal', 'venmo'] as const) {
      expect(normalizeHandle(provider, 'https://monzo.me/annalee')).toMatchObject({ ok: false });
    }
  });

  it('reports empty and too long', () => {
    expect(normalizeHandle('monzo', '   ')).toEqual({ ok: false, reason: 'empty' });
    expect(normalizeHandle('monzo', 'a'.repeat(201))).toEqual({ ok: false, reason: 'too_long' });
    expect(normalizeHandle('monzo', 'a'.repeat(100_000))).toEqual({
      ok: false,
      reason: 'too_long',
    });
  });

  it('accepts bank details as text and keeps them on one line', () => {
    expect(normalizeHandle('bank', 'Sort code 12-34-56, account 12345678')).toMatchObject({
      ok: true,
    });
    expect(normalizeHandle('bank', 'line one\nline two')).toMatchObject({ ok: false });
  });
});

describe('IBAN', () => {
  it.each(IBANS_OK)('accepts %s', (iban) => {
    expect(ibanChecksumOk(iban)).toBe(true);
    expect(normalizeHandle('iban', iban)).toEqual({ ok: true, value: iban });
  });
  it.each(IBANS_BAD)('rejects %s', (iban) => {
    expect(normalizeHandle('iban', iban)).toMatchObject({ ok: false });
  });
  it('groups by four', () => {
    expect(formatIban('GB29NWBK60161331926819')).toBe('GB29 NWBK 6016 1331 9268 19');
  });
});

describe('EPC payload', () => {
  it('has the fixed line layout', () => {
    const text = epcPayload({
      name: 'Ana Lee',
      iban: 'DE89370400440532013000',
      amountDecimal: '12.50',
      remittance: 'Flat 12',
    });
    expect(text.split('\n')).toEqual([
      'BCD',
      '002',
      '1',
      'SCT',
      '',
      'Ana Lee',
      'DE89370400440532013000',
      'EUR12.50',
      '',
      '',
      'Flat 12',
      '',
    ]);
  });

  it('keeps line breaks in names and notes out of the layout and cuts the length', () => {
    const text = epcPayload({
      name: `Ana\nEUR999\n${'x'.repeat(200)}`,
      iban: 'DE89370400440532013000',
      amountDecimal: '1.00',
      remittance: 'a\r\nb'.repeat(100),
    });
    const lines = text.split('\n');
    expect(lines).toHaveLength(12);
    expect([...(lines[5] as string)].length).toBeLessThanOrEqual(70);
    expect([...(lines[10] as string)].length).toBeLessThanOrEqual(140);
  });

  it('is made for a euro transfer with a payee name only', () => {
    const base = { provider: 'iban', handle: 'DE89370400440532013000', amount: 1250 } as const;
    const eur = buildPayment({ ...base, currency: 'EUR', payeeName: 'Ana', note: 'Rent' });
    expect(eur).toMatchObject({
      ok: true,
      kind: 'copy',
      field: 'iban',
      value: 'DE89 3704 0044 0532 0130 00',
    });
    if (!eur.ok || eur.kind !== 'copy') throw new Error('no copy');
    expect(eur.epc).toBe('BCD\n002\n1\nSCT\n\nAna\nDE89370400440532013000\nEUR12.50\n\n\nRent\n');
    expect(buildPayment({ ...base, currency: 'EUR' })).toMatchObject({ epc: null });
    expect(buildPayment({ ...base, currency: 'GBP', payeeName: 'Ana' })).toMatchObject({
      epc: null,
    });
  });

  it('bank details are copied as they are', () => {
    expect(
      buildPayment({
        provider: 'bank',
        handle: 'Sort code 12-34-56, account 12345678',
        amount: 100,
        currency: 'GBP',
      }),
    ).toEqual({
      ok: true,
      kind: 'copy',
      provider: 'bank',
      field: 'details',
      value: 'Sort code 12-34-56, account 12345678',
      epc: null,
    });
  });
});
