import { MAX_TITLE_LENGTH, newId } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  checkAmount,
  checkExpenseFields,
  evaluatePayers,
  expenseFieldsOk,
  newPayersDraft,
  parseAmountText,
  titleErrorOf,
  type PayersDraft,
} from '../../src/index';

/*
 * The field checks every expense-like form shares (Add and Edit expense, refund, recurring bill,
 * scan review): one table per rule, so a rule fixed here is fixed in every form.
 */

// Sorted, so the odd cent of an equal split goes to Ana.
const [ana = '', ben = '', cat = ''] = [newId(), newId(), newId()].sort();
const ctx = { currency: 'EUR', groupMemberIds: [ana, ben] };
const onePayer = newPayersDraft();
const fields = { title: 'Dinner', date: '2026-12-20', payerId: ana, payers: onePayer };

describe('amount field', () => {
  it.each([
    ['12.50', 'EUR', {}, { ok: true, amount: 1250 }],
    ['12.', 'EUR', {}, { ok: true, amount: 1200 }],
    ['0.1', 'EUR', {}, { ok: true, amount: 10 }],
    ['99999999999.99', 'EUR', {}, { ok: true, amount: 9_999_999_999_999 }],
    ['.5', 'EUR', {}, { ok: true, amount: 50 }],
    [' 7 ', 'JPY', {}, { ok: true, amount: 7 }],
    ['', 'EUR', {}, { ok: false, error: 'empty', digits: 2 }],
    ['', 'EUR', { emptyIsZero: true }, { ok: true, amount: 0 }],
    ['0', 'EUR', {}, { ok: false, error: 'zero', digits: 2 }],
    ['0', 'EUR', { allowZero: true }, { ok: true, amount: 0 }],
    ['-3', 'EUR', {}, { ok: false, error: 'negative', digits: 2 }],
    ['-3', 'EUR', { allowNegative: true }, { ok: true, amount: -300 }],
    ['-5', 'JPY', { allowNegative: true }, { ok: true, amount: -5 }],
    ['-0.00', 'EUR', { allowNegative: true }, { ok: false, error: 'zero', digits: 2 }],
    ['--5', 'EUR', { allowNegative: true }, { ok: false, error: 'invalid', digits: 2 }],
    ['-', 'EUR', { allowNegative: true }, { ok: false, error: 'invalid', digits: 2 }],
    ['1.234', 'EUR', {}, { ok: false, error: 'precision', digits: 2 }],
    ['1.5', 'JPY', {}, { ok: false, error: 'precision', digits: 0 }],
    ['abc', 'EUR', {}, { ok: false, error: 'invalid', digits: 2 }],
    ['1e3', 'EUR', {}, { ok: false, error: 'invalid', digits: 2 }],
    ['99999999999999999', 'EUR', {}, { ok: false, error: 'range', digits: 2 }],
  ] as const)('reads %j in %s %j', (text, currency, options, expected) => {
    expect(parseAmountText(text, currency, options)).toEqual(expected);
  });

  it.each([
    ['10.00', false, { total: 1000, amountError: null }],
    ['10.00', true, { total: -1000, amountError: null }],
    ['', true, { total: null, amountError: { error: 'empty', digits: 2 } }],
  ] as const)('gives the signed total of %j (refund %s)', (text, refund, expected) => {
    expect(checkAmount(text, 'EUR', refund)).toEqual(expected);
  });
});

describe('description', () => {
  it.each([
    ['Dinner', null],
    ['  Dinner  ', null],
    ['', 'title'],
    ['   ', 'title'],
    ['x'.repeat(MAX_TITLE_LENGTH), null],
    ['x'.repeat(MAX_TITLE_LENGTH + 1), 'titleLong'],
    ['Din\u0000ner', 'titleChars'],
  ] as const)('%j gives %s', (title, expected) => {
    expect(titleErrorOf(title)).toBe(expected);
  });
});

describe('date and one payer', () => {
  it.each([
    [{}, { titleError: null, dateError: false, payerError: false }],
    [{ date: '2026-02-30' }, { dateError: true }],
    [{ date: '' }, { dateError: true }],
    [{ payerId: '' }, { payerError: true }],
    [{ payerId: cat }, { payerError: true }],
    [{ title: '' }, { titleError: 'title' }],
  ])('%j', (change, expected) => {
    const checks = checkExpenseFields({ ...fields, ...change }, 1000, ctx);
    expect(checks).toMatchObject({ ...expected, payers: null });
    expect(expenseFieldsOk(checks)).toBe(Object.keys(change).length === 0);
  });
});

describe('several payers', () => {
  const several = (amounts: Record<string, string> = {}): PayersDraft => ({
    several: true,
    included: [ana, ben],
    amounts,
  });

  it.each([
    ['equal shares of the total', 1001, {}, { valid: true, amounts: { [ana]: 501, [ben]: 500 } }],
    [
      'the rest to the unpinned',
      1000,
      { [ana]: '7.00' },
      { valid: true, amounts: { [ana]: 700, [ben]: 300 } },
    ],
    [
      'short of the total',
      1000,
      { [ana]: '2', [ben]: '3' },
      { valid: false, balance: { kind: 'short', gap: 500 } },
    ],
    [
      'over the total',
      1000,
      { [ana]: '8', [ben]: '3' },
      { valid: false, balance: { kind: 'over', gap: 100 } },
    ],
    [
      'the unpinned at 0 when the pinned pass the total',
      1000,
      { [ana]: '12' },
      { valid: false, amounts: { [ana]: 1200, [ben]: 0 }, balance: { kind: 'over', gap: 200 } },
    ],
    [
      'no line for a payer at 0',
      1000,
      { [ana]: '10', [ben]: '0' },
      { valid: true, lines: [{ member_id: ana, amount: 1000 }] },
    ],
    [
      'a typed amount that does not read',
      1000,
      { [ana]: 'x' },
      { valid: false, fieldErrors: { [ana]: true } },
    ],
    ['no total yet', null, {}, { valid: false, balance: { kind: 'pending', gap: 0 } }],
    [
      'negative lines for a refund',
      -1000,
      {},
      {
        valid: true,
        amounts: { [ana]: 500, [ben]: 500 },
        lines: [{ amount: -500 }, { amount: -500 }],
      },
    ],
  ] as const)('%s', (_, total, amounts, expected) => {
    expect(evaluatePayers(several(amounts), { ...ctx, total })).toMatchObject(expected);
  });

  it('says who must pay when nobody is in the list', () => {
    const nobody = { several: true, included: [], amounts: {} };
    expect(evaluatePayers(nobody, { ...ctx, total: 1000 }).error).toBe('NO_PAYERS');
  });

  it('checks the payers in the shared field checks, against the total', () => {
    const checks = checkExpenseFields({ ...fields, payerId: '', payers: several() }, 1000, ctx);

    expect(checks.payerError).toBe(false);
    expect(checks.payers?.valid).toBe(true);
    expect(expenseFieldsOk(checks)).toBe(true);
  });
});
