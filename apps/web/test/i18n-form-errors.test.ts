import { describe, expect, it } from 'vitest';
import { expenses } from '../src/i18n/en.expenses';

/*
 * Form errors are written out in full so the code reads exactly like the screen. This keeps
 * them in one shape, "Field: what to do.", and keeps the shared phrases spelled the same.
 */

const FIELDS = ['Amount', 'Description', 'Date', 'Paid by', 'Split', 'Discount', 'Tax'];
const SHAPE = new RegExp(`^(${FIELDS.join('|')}): [a-z].*\\.$`);

const { form, split } = expenses;
const formErrors = {
  ...form.errors,
  amountPrecision: form.errors.amountPrecision(2, 'EUR'),
  titleLong: form.errors.titleLong(80),
};
const tables = { form: formErrors, payers: form.payers.errors, split: split.errors };

/** The text after "Field: ". */
const ruleOf = (message: string) => message.slice(message.indexOf(': ') + 2);

describe('form error wording', () => {
  it.each(Object.entries(tables))('%s errors read "Field: what to do."', (_, table) => {
    for (const message of Object.values(table)) expect(message).toMatch(SHAPE);
  });

  it('says the same thing for the same problem in the payer and split tables', () => {
    const own = new Set(['UNKNOWN_MEMBER']); // "a payer" vs "a member" on purpose
    for (const [code, payerMessage] of Object.entries(form.payers.errors)) {
      if (own.has(code)) continue;
      const splitMessage = split.errors[code as keyof typeof split.errors];
      expect(ruleOf(payerMessage), code).toBe(ruleOf(splitMessage));
    }
  });

  it('asks for the amount the same way everywhere', () => {
    const amount = split.errors.EXPENSE_ZERO;
    expect(form.errors.amountEmpty).toBe(amount);
    expect(form.errors.amountInvalid).toBe(amount);
    expect(form.payers.errors.EXPENSE_ZERO).toBe(amount);
    expect(form.errors.amountNegative.startsWith(amount)).toBe(true);
    expect(form.errors.payer).toBe(form.payers.errors.NO_PAYERS);
  });
});
