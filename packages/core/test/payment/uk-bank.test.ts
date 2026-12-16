import { describe, expect, it } from 'vitest';
import {
  buildPayment,
  cleanAccountNumber,
  cleanSortCode,
  normalizeHandle,
  parseBankDetails,
  readUkBank,
  ukBankText,
  ukBankValue,
} from '../../src/index';

// Made-up details only: sort code 00-00-00 is not a real branch.
const PARTS = { name: 'Alex Sample', sortCode: '00-00-00', account: '12345678' };

describe('UK bank details', () => {
  it('cleans a sort code and an account number', () => {
    expect(cleanSortCode('00 00 00')).toBe('00-00-00');
    expect(cleanSortCode('000000')).toBe('00-00-00');
    expect(cleanSortCode('00-00-0')).toBeNull();
    expect(cleanAccountNumber('1234 5678')).toBe('12345678');
    expect(cleanAccountNumber('1234567')).toBe('01234567');
    expect(cleanAccountNumber('123456789')).toBeNull();
  });

  it('stores the three parts as one value and reads them back', () => {
    const v = ukBankValue({ name: '  Alex   Sample ', sortCode: '000000', account: '12345678' });
    expect(v).toEqual({ ok: true, value: '00-00-00 12345678 Alex Sample' });
    expect(readUkBank('00-00-00 12345678 Alex Sample')).toEqual(PARTS);
    expect(readUkBank('Sort code 00-00-00, account 12345678')).toBeNull();
  });

  it('names the first part that is wrong', () => {
    expect(ukBankValue({ ...PARTS, name: '' })).toEqual({ ok: false, field: 'name' });
    expect(ukBankValue({ ...PARTS, name: '<b>A</b>' })).toEqual({ ok: false, field: 'name' });
    expect(ukBankValue({ ...PARTS, sortCode: '12' })).toEqual({ ok: false, field: 'sortCode' });
    expect(ukBankValue({ ...PARTS, account: 'abc' })).toEqual({ ok: false, field: 'account' });
  });

  it('reads the labelled share text of a banking app, skipping BIC', () => {
    const text = [
      'Hey, here are my account details:',
      'Account name: SAMPLE MS',
      'Sort Code: 00-00-00',
      'Account number: 12345678',
      'BIC: TESTGB2L',
      'IBAN: GB82 WEST 1234 5698 7654 32',
    ].join('\n');
    expect(parseBankDetails(text)).toEqual({
      name: 'SAMPLE MS',
      sortCode: '00-00-00',
      account: '12345678',
      iban: 'GB82WEST12345698765432',
    });
  });

  it('reads the name after a greeting, as other banks share it', () => {
    const text =
      'Here are my account details: Alex Sample\r\nSort code: 00-00-00\r\nAccount number: 1234567';
    expect(parseBankDetails(text)).toEqual({
      name: 'Alex Sample',
      sortCode: '00-00-00',
      account: '01234567',
    });
  });

  it('reads the name on the line after the greeting', () => {
    const text =
      'Here are my account details:\nAlex Sample\nSort code: 000000\nAccount number: 12345678';
    expect(parseBankDetails(text)).toEqual({
      name: 'Alex Sample',
      sortCode: '00-00-00',
      account: '12345678',
    });
  });

  it('keeps a labelled name over the greeting, and finds nothing in plain text', () => {
    expect(parseBankDetails('My details: Someone\nAccount name: Alex Sample')?.name).toBe(
      'Alex Sample',
    );
    expect(parseBankDetails('just some words')).toBeNull();
  });

  it('copies all details in the same labelled form', () => {
    expect(ukBankText(PARTS, 'GB82 WEST 1234 5698 7654 32')).toBe(
      'Account name: Alex Sample\nSort code: 00-00-00\nAccount number: 12345678\nIBAN: GB82 WEST 1234 5698 7654 32',
    );
  });

  it('is a copy-only handle for pounds', () => {
    expect(normalizeHandle('uk_bank', '00-00-00  12345678 Alex Sample')).toEqual({
      ok: true,
      value: '00-00-00 12345678 Alex Sample',
    });
    expect(normalizeHandle('uk_bank', 'Sort code 00-00-00')).toMatchObject({ ok: false });
    const handle = '00-00-00 12345678 Alex Sample';
    expect(buildPayment({ provider: 'uk_bank', handle, amount: 1600, currency: 'GBP' })).toEqual({
      ok: true,
      kind: 'copy',
      provider: 'uk_bank',
      field: 'uk_bank',
      value: handle,
      epc: null,
    });
    expect(buildPayment({ provider: 'uk_bank', handle, amount: 1600, currency: 'EUR' })).toEqual({
      ok: false,
      provider: 'uk_bank',
      reason: 'currency_not_supported',
    });
  });
});
