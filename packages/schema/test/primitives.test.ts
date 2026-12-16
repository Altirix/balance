import { describe, expect, it } from 'vitest';
import {
  CurrencyCode,
  IsoDate,
  ItemSplitInputs,
  MAX_MINOR_AMOUNT,
  linePlaces,
  MAX_RECEIPT_PICTURES,
  MAX_RECEIPT_PICTURE_TOP,
  MAX_RECEIPT_TAX_GROUPS,
  MinorAmount,
  RECEIPT_BOX_SCALE,
  ReceiptBox,
  Rate,
  ServiceSplit,
  ServiceSplitMode,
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

  describe('receipt positions and pictures (I24)', () => {
    const line = {
      item_id: '01900000-0000-7000-8000-000000000001',
      price: 899,
      assignees: [],
    };
    const base = { discount: 0, tax: 0, tax_included: false, tip: 0 };
    const picture = (n: number) => ({
      attachment_id: `01900000-0000-7000-8000-00000000010${n}`,
      top: n * 20_000,
    });
    const box = { x0: 100, y0: 2000, x1: 9000, y1: 2600 };

    it('keeps inputs without positions valid', () => {
      expect(ItemSplitInputs.safeParse({ ...base, items: [line] }).success).toBe(true);
      expect(
        ItemSplitInputs.safeParse({ ...base, items: [line], receipt_pictures: [] }).success,
      ).toBe(true);
    });

    it('takes a line position that names a picture, with a coupon box', () => {
      const ok = {
        ...base,
        items: [{ ...line, position: { picture: 1, box, coupon: { ...box, y0: 2600, y1: 2900 } } }],
        receipt_pictures: [picture(0), picture(1)],
      };
      expect(ItemSplitInputs.safeParse(ok).success).toBe(true);
    });

    it('refuses a position whose picture index is not in the list', () => {
      const none = { ...base, items: [{ ...line, position: { picture: 0, box } }] };
      expect(ItemSplitInputs.safeParse(none).success).toBe(false);
      const past = {
        ...none,
        receipt_pictures: [picture(0)],
        items: [{ ...line, position: { picture: 1, box } }],
      };
      expect(ItemSplitInputs.safeParse(past).success).toBe(false);
      const over = {
        ...past,
        items: [{ ...line, position: { picture: MAX_RECEIPT_PICTURES, box } }],
      };
      expect(ItemSplitInputs.safeParse(over).success).toBe(false);
    });

    it('takes every place of a combined line, each naming a picture, at least two', () => {
      const receipt_pictures = [picture(0), picture(1)];
      const lower = { ...box, y0: 5000, y1: 5600 };
      const places = [
        { picture: 0, box },
        { picture: 1, box: lower },
      ];
      const placed = { ...line, position: places[0], positions: places };
      expect(
        ItemSplitInputs.safeParse({ ...base, items: [placed], receipt_pictures }).success,
      ).toBe(true);
      const one = { ...placed, positions: [places[0]] };
      expect(ItemSplitInputs.safeParse({ ...base, items: [one], receipt_pictures }).success).toBe(
        false,
      );
      const past = { ...placed, positions: [...places, { picture: 2, box }] };
      expect(ItemSplitInputs.safeParse({ ...base, items: [past], receipt_pictures }).success).toBe(
        false,
      );
      expect(linePlaces(placed)).toEqual(places);
      expect(linePlaces({ position: places[0] })).toEqual([places[0]]);
      expect(linePlaces({})).toEqual([]);
    });

    it('checks box bounds and size', () => {
      expect(ReceiptBox.safeParse(box).success).toBe(true);
      expect(
        ReceiptBox.safeParse({ x0: 0, y0: 0, x1: RECEIPT_BOX_SCALE, y1: RECEIPT_BOX_SCALE })
          .success,
      ).toBe(true);
      for (const bad of [
        { ...box, x1: RECEIPT_BOX_SCALE + 1 },
        { ...box, y0: -1 },
        { ...box, x0: 9000 },
        { ...box, y1: 2000 },
        { ...box, x0: 0.5 },
        { x0: 1, y0: 1, x1: 2 },
        { ...box, extra: 1 },
      ]) {
        expect(ReceiptBox.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
      }
    });

    it('checks the picture list: count, unique attachments, top bound', () => {
      const pics = Array.from({ length: MAX_RECEIPT_PICTURES + 1 }, (_, i) => picture(i));
      expect(
        ItemSplitInputs.safeParse({ ...base, items: [line], receipt_pictures: pics }).success,
      ).toBe(false);
      expect(
        ItemSplitInputs.safeParse({
          ...base,
          items: [line],
          receipt_pictures: [picture(0), picture(0)],
        }).success,
      ).toBe(false);
      expect(
        ItemSplitInputs.safeParse({
          ...base,
          items: [line],
          receipt_pictures: [{ ...picture(0), top: MAX_RECEIPT_PICTURE_TOP + 1 }],
        }).success,
      ).toBe(false);
      expect(
        ItemSplitInputs.safeParse({
          ...base,
          items: [line],
          receipt_pictures: [{ attachment_id: 'not-an-id', top: 0 }],
        }).success,
      ).toBe(false);
    });
  });

  describe('service split (I26)', () => {
    const line = {
      item_id: '01900000-0000-7000-8000-000000000001',
      price: 899,
      assignees: [],
    };
    const base = { items: [line], discount: 0, tax: 0, tax_included: false, service: 400, tip: 0 };
    const member = '01900000-0000-7000-8000-000000000201';

    it('keeps inputs without a rule valid, as before the field existed', () => {
      const parsed = ItemSplitInputs.safeParse(base);
      expect(parsed.success).toBe(true);
      expect(parsed.data && 'service_split' in parsed.data).toBe(false);
    });

    it('takes each mode, and a member for one person', () => {
      expect(ServiceSplitMode.options).toEqual(['proportional', 'equal', 'member']);
      for (const rule of [
        { mode: 'proportional' },
        { mode: 'equal' },
        { mode: 'member', member_id: member },
      ]) {
        expect(ItemSplitInputs.safeParse({ ...base, service_split: rule }).success).toBe(true);
      }
    });

    it('refuses an unknown mode, a missing or bad member, and extra keys', () => {
      for (const rule of [
        { mode: 'half' },
        { mode: 'member' },
        { mode: 'member', member_id: 'not-an-id' },
        { mode: 'equal', member_id: member },
        { mode: 'proportional', share: 1 },
        'equal',
        null,
      ]) {
        expect(ServiceSplit.safeParse(rule).success).toBe(false);
        expect(ItemSplitInputs.safeParse({ ...base, service_split: rule }).success).toBe(false);
      }
    });
  });
});
