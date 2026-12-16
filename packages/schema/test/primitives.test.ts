import { describe, expect, it } from 'vitest';
import {
  CurrencyCode,
  IsoDate,
  ItemSplitInputs,
  MAX_MINOR_AMOUNT,
  MAX_RECEIPT_TAX_GROUPS,
  MinorAmount,
  Rate,
  TaxCode,
  TaxRatePercent,
  TimeZone,
} from '../src/index';

describe('primitives', () => {
  it('checks currency codes', () => {
    expect(CurrencyCode.safeParse('JPY').success).toBe(true);
    expect(CurrencyCode.safeParse('JP').success).toBe(false);
  });

  it('checks minor amounts', () => {
    expect(MinorAmount.safeParse(-MAX_MINOR_AMOUNT).success).toBe(true);
    expect(MinorAmount.safeParse(MAX_MINOR_AMOUNT + 1).success).toBe(false);
    expect(MinorAmount.safeParse(1.5).success).toBe(false);
  });

  it('checks rates as decimal strings', () => {
    for (const ok of ['1', '0.8571', '1.166725003', '0.005276084949', '162.45', '1.50']) {
      expect(Rate.safeParse(ok).success, ok).toBe(true);
    }
    for (const bad of ['0', '0.000', '-1', '1e3', '.5', '01', '12345678901', '1.1234567891', '']) {
      expect(Rate.safeParse(bad).success, bad).toBe(false);
    }
  });

  it('checks dates and time zones', () => {
    expect(IsoDate.safeParse('2027-02-29').success).toBe(false);
    expect(IsoDate.safeParse('2028-02-29').success).toBe(true);
    expect(TimeZone.safeParse('America/Argentina/Buenos_Aires').success).toBe(true);
    expect(TimeZone.safeParse('Berlin time').success).toBe(false);
  });

  it('checks tax codes and tax rates (04 section 3.11)', () => {
    for (const ok of ['A', 'Z', 'TX', '1', 'ABCD'])
      expect(TaxCode.safeParse(ok).success, ok).toBe(true);
    for (const bad of ['', 'a', 'ABCDE', 'A*', ' A']) {
      expect(TaxCode.safeParse(bad).success, bad).toBe(false);
    }
    for (const ok of ['0', '20', '5.5', '8.875', '100', '100.0', '7.6543']) {
      expect(TaxRatePercent.safeParse(ok).success, ok).toBe(true);
    }
    for (const bad of ['100.01', '101', '-1', '20%', '1.23456', '020', '.5', '1e1']) {
      expect(TaxRatePercent.safeParse(bad).success, bad).toBe(false);
    }
  });

  it('keeps old item split inputs valid and checks tax groups', () => {
    const line = {
      item_id: '01900000-0000-7000-8000-000000000001',
      price: 899,
      assignees: [],
    };
    const old = { items: [line], discount: 0, tax: 0, tax_included: false, tip: 0 };
    expect(ItemSplitInputs.safeParse(old).success).toBe(true);
    const taxed = {
      ...old,
      items: [{ ...line, tax_code: 'A', coupon: 450 }],
      tax: 90,
      tax_groups: [{ code: 'A', rate: '20', amount: 90 }],
    };
    expect(ItemSplitInputs.safeParse(taxed).success).toBe(true);
    const dup = { ...taxed, tax_groups: [taxed.tax_groups[0], taxed.tax_groups[0]] };
    expect(ItemSplitInputs.safeParse(dup).success).toBe(false);
    const many = {
      ...taxed,
      tax_groups: Array.from({ length: MAX_RECEIPT_TAX_GROUPS + 1 }, (_, i) => ({
        code: `C${i}`,
        amount: 0,
      })),
    };
    expect(ItemSplitInputs.safeParse(many).success).toBe(false);
    expect(ItemSplitInputs.safeParse({ ...taxed, items: [{ ...line, coupon: 0 }] }).success).toBe(
      false,
    );
    expect(
      ItemSplitInputs.safeParse({ ...taxed, tax_groups: [{ code: 'A', amount: -1 }] }).success,
    ).toBe(false);
  });
});
