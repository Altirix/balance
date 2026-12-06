import { RecurringCreatedPayload, type ExpenseCreatedPayload, type Split } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  buildOccurrenceExpense,
  computeShares,
  convertExpenseLines,
  lockRate,
  ProjectionError,
  RecurrenceError,
  validateBaseMatchesRate,
  validateExpenseInvariants,
} from '../../src/index';
import { body, expensePayload, KIND, uid } from '../projection/builders';
import { IDS, richGroup } from '../projection/fixture';

const A = uid(KIND.member, 1);
const B = uid(KIND.member, 2);
const C = uid(KIND.member, 3);

/** A foreign expense whose base values come from `convertExpenseLines`. */
function foreign(
  amount: number,
  currency: string,
  baseCurrency: string,
  rate: string,
  split: Split,
  members: readonly string[],
  rateSource = 'provider',
): ExpenseCreatedPayload {
  const shares = computeShares(amount, split, { memberIds: members });
  const converted = convertExpenseLines({
    amount,
    currency,
    baseCurrency,
    rate,
    payers: [{ member_id: A, amount }],
    shares,
  });
  return expensePayload(amount, A, [], {
    currency,
    rate,
    rate_source: rateSource,
    split,
    base_amount: converted.base_amount,
    payers: converted.payers,
    shares: converted.shares,
  }) as ExpenseCreatedPayload;
}

const EQUAL = {
  method: 'equal',
  inputs: { participants: [A, B, C].map((member_id) => ({ member_id })) },
} as Split;

function asg(id: string) {
  return { member_id: id, weight: 1 };
}

/** Section 3.3 receipt: total 7815 after discount, tax, and tip. */
const RECEIPT: Split = {
  method: 'item',
  inputs: {
    items: [
      { item_id: uid(KIND.item, 1), price: 1800, assignees: [A, B, C].map(asg) },
      { item_id: uid(KIND.item, 2), price: 1450, assignees: [asg(A)] },
      { item_id: uid(KIND.item, 3), price: 975, assignees: [asg(B)] },
      { item_id: uid(KIND.item, 4), price: 2400, assignees: [B, C].map(asg) },
    ],
    discount: 500,
    tax: 490,
    tax_included: false,
    tip: 1200,
  },
} as Split;

function codes(e: ExpenseCreatedPayload, baseCurrency: string): string[] {
  return validateExpenseInvariants(e, { baseCurrency }).map((v) => v.invariant);
}

function withShareBases(e: ExpenseCreatedPayload, bases: readonly number[]): ExpenseCreatedPayload {
  return { ...e, shares: e.shares.map((s, i) => ({ ...s, base_amount: bases[i] as number })) };
}

describe('BASE_MATCHES_RATE (D11, section 4.3)', () => {
  it.each<[string, ExpenseCreatedPayload, string]>([
    ['4.4 EUR in GBP', foreign(10000, 'EUR', 'GBP', '0.8571', EQUAL, [A, B, C]), 'GBP'],
    ['4.6 JPY in GBP', foreign(4800, 'JPY', 'GBP', '0.005276084949', EQUAL, [A, B, C]), 'GBP'],
    ['a KWD refund in JPY', foreign(-10001, 'KWD', 'JPY', '495.5', EQUAL, [A, B, C]), 'JPY'],
    ['an item split in USD', foreign(7815, 'EUR', 'USD', '1.085', RECEIPT, [A, B, C]), 'USD'],
    ['a manual rate', foreign(999, 'USD', 'EUR', '0.9', EQUAL, [A, B, C], 'manual'), 'EUR'],
    [
      'a provisional rate',
      foreign(10000, 'EUR', 'GBP', '0.86', EQUAL, [A, B, C], 'provisional'),
      'GBP',
    ],
  ])('accepts %s', (_name, expense, baseCurrency) => {
    expect(codes(expense, baseCurrency)).toEqual([]);
  });

  it('keeps existing same-currency events with rate "1" valid', () => {
    const e = expensePayload(1001, A, [
      [A, 501],
      [B, 500],
    ]) as ExpenseCreatedPayload;
    expect(codes(e, 'EUR')).toEqual([]);
    expect(codes({ ...e, rate: '1.00' }, 'EUR')).toEqual([]);
  });

  it('rejects a rate other than 1 between equal currencies', () => {
    const e = expensePayload(1000, A, [[A, 1000]]) as ExpenseCreatedPayload;
    expect(codes({ ...e, rate: '0.9' }, 'EUR')).toEqual(['BASE_MATCHES_RATE']);
  });

  it('rejects a base amount that is not the converted total, for every source', () => {
    for (const source of ['provider', 'manual', 'provisional']) {
      const e = foreign(10000, 'EUR', 'GBP', '0.8571', EQUAL, [A, B, C], source);
      // Same lines, total and rate disagree: 8571 is right for 0.8571, not for 0.8572.
      expect(codes({ ...e, rate: '0.8572' }, 'GBP')).toEqual(['BASE_MATCHES_RATE']);
    }
  });

  it('rejects per-share conversion (4.4 wrong method)', () => {
    const e = foreign(10000, 'EUR', 'GBP', '0.8571', EQUAL, [A, B, C]);
    const perShare = withShareBases(e, [2858, 2857, 2857]);
    expect(codes(perShare, 'GBP')).toEqual(['I04']);
    const payer = { member_id: A, amount: 10000, base_amount: 8572 };
    const fudged = { ...perShare, base_amount: 8572, payers: [payer] } as ExpenseCreatedPayload;
    expect(codes(fudged, 'GBP')).toEqual(['BASE_MATCHES_RATE']);
  });

  it('rejects base lines that sum right but are not the allocation', () => {
    const e = foreign(10000, 'EUR', 'GBP', '0.8571', EQUAL, [A, B, C]);
    const out = validateBaseMatchesRate(withShareBases(e, [2858, 2857, 2856]), 'GBP');
    expect(out.map((v) => v.invariant)).toEqual(['BASE_MATCHES_RATE']);
    expect(out[0]?.message).toContain('shares base amounts');
  });

  it('rejects an absurd or unusable rate without throwing', () => {
    const e = foreign(10000, 'EUR', 'GBP', '0.8571', EQUAL, [A, B, C]);
    expect(codes({ ...e, rate: '0.00000000001' }, 'GBP')).toContain('BASE_MATCHES_RATE');
    const big = foreign(1000, 'EUR', 'GBP', '1', EQUAL, [A, B, C]);
    expect(validateBaseMatchesRate({ ...big, amount: 9_999_999_999_999 }, 'GBP')).toHaveLength(1);
  });

  it('is skipped without a base currency and for an unknown currency (I11)', () => {
    const e = foreign(10000, 'EUR', 'GBP', '0.8571', EQUAL, [A, B, C]);
    expect(validateExpenseInvariants({ ...e, rate: '0.9' })).toEqual([]);
    expect(validateBaseMatchesRate({ ...e, currency: 'QQQ' }, 'GBP')).toEqual([]);
  });
});

describe('I12 in the base currency', () => {
  it('rejects line base amounts that differ from the amounts, even when the totals agree', () => {
    const e = expensePayload(100, A, [
      [A, 50],
      [B, 50],
    ]) as ExpenseCreatedPayload;
    expect(codes(withShareBases(e, [60, 40]), 'EUR')).toEqual(['I12']);
    expect(codes({ ...e, base_amount: 90 }, 'EUR')).toContain('I12');
  });
});

describe('BASE_MATCHES_RATE in the fold', () => {
  it('accepts a converted expense and rejects a tampered base amount', () => {
    const { log, ana, ben } = richGroup();
    const converted = convertExpenseLines({
      amount: 10000,
      currency: 'GBP',
      baseCurrency: 'EUR',
      rate: '1.166725003',
      payers: [{ member_id: ana, amount: 10000 }],
      shares: [
        { member_id: ana, amount: 5000 },
        { member_id: ben, amount: 5000 },
      ],
    });
    const payload = expensePayload(10000, ana, [], {
      currency: 'GBP',
      rate: '1.166725003',
      rate_source: 'provider',
      base_amount: converted.base_amount,
      payers: converted.payers,
      shares: converted.shares,
      split: {
        method: 'equal',
        inputs: { participants: [{ member_id: ana }, { member_id: ben }] },
      },
    });
    expect(converted.base_amount).toBe(11667);
    log.add(uid(KIND.entity, 901), body('expense.created', payload));
    try {
      log.add(IDS.expense, body('expense.updated', { ...payload, rate: '1.2' }));
      throw new Error('expected INVARIANT_VIOLATION');
    } catch (error) {
      expect(error).toBeInstanceOf(ProjectionError);
      const err = error as ProjectionError;
      expect(err.code).toBe('INVARIANT_VIOLATION');
      expect(err.violations.map((v) => v.invariant)).toEqual(['BASE_MATCHES_RATE']);
    }
  });
});

describe('buildOccurrenceExpense with a locked rate', () => {
  const bill = RecurringCreatedPayload.parse({
    title: 'Rent',
    amount: 150000,
    currency: 'GBP',
    payer_member_id: A,
    preset_id: null,
    split: EQUAL,
    category_id: uid(KIND.entity, 300),
    frequency: 'monthly',
    anchor_date: '2027-07-01',
    day_of_month: null,
    end_date: null,
    pro_rata: false,
  });
  const base = {
    billId: uid(KIND.entity, 100),
    bill,
    occurrenceDate: '2027-07-01',
    baseCurrency: 'EUR',
    roster: { activeMemberIds: [A, B, C] },
  };

  it('still throws CURRENCY_CONVERSION_UNSUPPORTED without a rate', () => {
    expect(() => buildOccurrenceExpense(base)).toThrow(RecurrenceError);
    try {
      buildOccurrenceExpense({ ...base, rate: null });
    } catch (error) {
      expect((error as RecurrenceError).code).toBe('CURRENCY_CONVERSION_UNSUPPORTED');
    }
  });

  it('converts the total once and allocates the lines', () => {
    const lock = lockRate({
      table: { pivot: 'EUR', days: { '2027-06-30': { GBP: '0.8571' } } },
      expenseDate: '2027-07-01',
      from: 'GBP',
      to: 'EUR',
    });
    if (lock.status !== 'locked') throw new Error('expected a rate');
    const { payload } = buildOccurrenceExpense({ ...base, rate: lock });
    // 1500.00 GBP x 1.166725003 = 1750.0875045 EUR.
    // No rate on the run date: the rate of 30 June, stored as the rate date (D12).
    expect(payload).toMatchObject({
      rate: '1.166725003',
      rate_source: 'provider',
      rate_date: '2027-06-30',
    });
    expect(payload.base_amount).toBe(175009);
    expect(payload.payers).toEqual([{ member_id: A, amount: 150000, base_amount: 175009 }]);
    expect(payload.shares.map((s) => s.base_amount)).toEqual([58337, 58336, 58336]);
    expect(validateExpenseInvariants(payload, { baseCurrency: 'EUR' })).toEqual([]);
  });

  it('ignores a rate for a bill in the base currency', () => {
    const { payload } = buildOccurrenceExpense({
      ...base,
      baseCurrency: 'GBP',
      rate: { rate: '0.5', source: 'manual', rateDate: null },
    });
    expect(payload).toMatchObject({ rate: '1', rate_source: 'provider', base_amount: 150000 });
    expect(payload.rate_date).toBeUndefined();
  });

  it('stores the rate date of a weekend run: Friday for a Saturday', () => {
    const saturday = RecurringCreatedPayload.parse({ ...bill, anchor_date: '2027-07-03' });
    const { payload } = buildOccurrenceExpense({
      ...base,
      bill: saturday,
      occurrenceDate: '2027-07-03',
      rate: { rate: '1.2', source: 'provider', rateDate: '2027-07-02' },
    });
    expect(payload).toMatchObject({ expense_date: '2027-07-03', rate_date: '2027-07-02' });
  });

  it('stores no rate date for a manual rate', () => {
    const { payload } = buildOccurrenceExpense({
      ...base,
      rate: { rate: '1.2', source: 'manual', rateDate: '2027-07-01' },
    });
    expect(payload.rate_source).toBe('manual');
    expect(payload.rate_date).toBeUndefined();
  });

  it.each([
    ['after the run date', '2027-07-02'],
    ['before the look-back window', '2027-06-23'],
  ])('turns a provider rate date %s into EXPENSE_INVALID', (_name, rateDate) => {
    try {
      buildOccurrenceExpense({ ...base, rate: { rate: '1.2', source: 'provider', rateDate } });
      throw new Error('expected EXPENSE_INVALID');
    } catch (error) {
      expect((error as RecurrenceError).code).toBe('EXPENSE_INVALID');
    }
  });

  it('turns an unusable rate into EXPENSE_INVALID', () => {
    try {
      buildOccurrenceExpense({ ...base, rate: { rate: '0', source: 'manual', rateDate: null } });
      throw new Error('expected EXPENSE_INVALID');
    } catch (error) {
      expect((error as RecurrenceError).code).toBe('EXPENSE_INVALID');
    }
  });
});
