import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SCAN_MAX_IMAGE_BYTES,
  MAX_ATTACHMENT_BYTES,
  MAX_MINOR_AMOUNT,
  MAX_RECEIPT_ITEMS,
  MAX_SCAN_IMAGE_BYTES,
  SCAN_JOB_ID_LENGTH,
  SCAN_MAX_ITEMS,
  SCAN_MAX_MODEL_ITEMS,
  SCAN_MAX_MODEL_TEXT_LENGTH,
  SCAN_MAX_QUANTITY,
  ScanDraft,
  ScanJobCreatedResponse,
  ScanJobResponse,
  ScanModelOutput,
  ScanStatusResponse,
  scanModelJsonSchema,
} from '../src/index';

const ID = 'A'.repeat(SCAN_JOB_ID_LENGTH);

const good = {
  currency: 'EUR',
  items: [{ name: 'Milk', quantity: 2, unit_price: '1.19', line_price: '2.38' }],
  tax: '0.20',
  tip: null,
  discount: null,
  total: '2.58',
};

describe('scan limits', () => {
  it('keep the shape limits in step', () => {
    expect(SCAN_MAX_ITEMS).toBe(MAX_RECEIPT_ITEMS);
    expect(SCAN_MAX_MODEL_ITEMS).toBeGreaterThanOrEqual(SCAN_MAX_ITEMS);
    // The default image size is the size that the web app makes. The cap fits the 3 MB of Caddy.
    expect(DEFAULT_SCAN_MAX_IMAGE_BYTES).toBe(MAX_ATTACHMENT_BYTES);
    expect(MAX_SCAN_IMAGE_BYTES).toBeLessThanOrEqual(3_000_000);
    expect(DEFAULT_SCAN_MAX_IMAGE_BYTES).toBeLessThanOrEqual(MAX_SCAN_IMAGE_BYTES);
  });

  it('keep unit price times quantity an exact integer', () => {
    expect(MAX_MINOR_AMOUNT * SCAN_MAX_QUANTITY).toBeLessThan(Number.MAX_SAFE_INTEGER);
    expect(MAX_MINOR_AMOUNT * SCAN_MAX_ITEMS * 3).toBeLessThan(Number.MAX_SAFE_INTEGER);
  });
});

describe('ScanModelOutput', () => {
  it('reads a good answer, with text or number amounts and missing keys', () => {
    expect(ScanModelOutput.safeParse(good).success).toBe(true);
    expect(
      ScanModelOutput.safeParse({ items: [{ name: 'Tea', line_price: 2.5, quantity: 1 }] }).success,
    ).toBe(true);
    expect(ScanModelOutput.safeParse({ items: [] }).success).toBe(true);
  });

  it('is strict: an extra key anywhere is refused', () => {
    expect(ScanModelOutput.safeParse({ ...good, url: 'https://evil.example' }).success).toBe(false);
    expect(
      ScanModelOutput.safeParse({ ...good, items: [{ name: 'x', action: 'fetch' }] }).success,
    ).toBe(false);
  });

  it('refuses wrong types and a missing item list', () => {
    expect(ScanModelOutput.safeParse({ ...good, items: 'Tea 2.00' }).success).toBe(false);
    expect(ScanModelOutput.safeParse({ currency: 'EUR' }).success).toBe(false);
    expect(ScanModelOutput.safeParse({ items: [{ name: 5 }] }).success).toBe(false);
    expect(ScanModelOutput.safeParse({ items: [], total: { value: 1 } }).success).toBe(false);
    expect(ScanModelOutput.safeParse([]).success).toBe(false);
  });

  it('caps the item count, the text length, and the amount text length', () => {
    const many = Array.from({ length: SCAN_MAX_MODEL_ITEMS + 1 }, () => ({ name: 'x' }));
    expect(ScanModelOutput.safeParse({ items: many }).success).toBe(false);
    const long = 'x'.repeat(SCAN_MAX_MODEL_TEXT_LENGTH + 1);
    expect(ScanModelOutput.safeParse({ items: [{ name: long }] }).success).toBe(false);
    expect(ScanModelOutput.safeParse({ items: [], total: '1'.repeat(33) }).success).toBe(false);
  });
});

describe('scanModelJsonSchema', () => {
  it('is a closed object schema made from the Zod schema', () => {
    const schema = scanModelJsonSchema();
    expect(schema.$schema).toBeUndefined();
    expect(schema.type).toBe('object');
    expect(schema.additionalProperties).toBe(false);
    expect(Object.keys(schema.properties as object).sort()).toEqual(
      [
        'currency',
        'discount',
        'item_count',
        'items',
        'savings',
        'service',
        'tax',
        'tax_included',
        'tax_summary',
        'tip',
        'total',
      ].sort(),
    );
    expect(schema.required).toEqual(['items']);
  });
});

describe('scan tax fields (04 section 3.11)', () => {
  it('reads line codes, a tax summary, the item count, and savings from the model', () => {
    const answer = {
      ...good,
      items: [
        { name: 'Dates', line_price: '8.99', tax_code: 'Z' },
        { name: 'Coupon', line_price: '-4.50', tax_code: 'Z' },
      ],
      tax_summary: [{ code: 'A', rate: '20.00%', net: '163.74', tax: '32.74', gross: null }],
      item_count: 45,
      savings: '50.00',
    };
    expect(ScanModelOutput.safeParse(answer).success).toBe(true);
    expect(
      ScanModelOutput.safeParse({ ...answer, tax_summary: [{ code: 'A', url: 'x' }] }).success,
    ).toBe(false);
  });

  it('checks the draft tax groups, line codes, and coupons', () => {
    const draft = {
      currency: 'GBP',
      items: [
        {
          name: 'Dates',
          quantity: 1,
          unit_minor: null,
          line_minor: 899,
          tax_code: 'Z',
          coupon_minor: 450,
        },
      ],
      tax_minor: 0,
      tip_minor: 0,
      discount_minor: 0,
      total_minor: 449,
      tax_groups: [{ code: 'Z', rate: '0', net_minor: 449, tax_minor: 0 }],
      item_count: 1,
      savings_minor: 450,
    };
    expect(ScanDraft.safeParse(draft).success).toBe(true);
    expect(ScanDraft.safeParse({ ...draft, tax_groups: [{ code: 'Z' }] }).success).toBe(false);
    expect(
      ScanDraft.safeParse({ ...draft, tax_groups: [draft.tax_groups[0], draft.tax_groups[0]] })
        .success,
    ).toBe(false);
    const bad = { ...draft.items[0], tax_code: 'z' };
    expect(ScanDraft.safeParse({ ...draft, items: [bad] }).success).toBe(false);
  });
});

describe('ScanDraft', () => {
  const draft = {
    currency: 'EUR',
    items: [{ name: 'Milk', quantity: 2, unit_minor: 119, line_minor: 238 }],
    tax_minor: 20,
    tip_minor: 0,
    discount_minor: 0,
    total_minor: 258,
  };

  it('reads a draft and a draft with no total', () => {
    expect(ScanDraft.safeParse(draft).success).toBe(true);
    expect(ScanDraft.safeParse({ ...draft, total_minor: null }).success).toBe(true);
  });

  it('refuses a negative line, a zero quantity, a fraction, and an extra key', () => {
    const line = (patch: object) => ({ ...draft, items: [{ ...draft.items[0], ...patch }] });
    expect(ScanDraft.safeParse(line({ line_minor: -1 })).success).toBe(false);
    expect(ScanDraft.safeParse(line({ quantity: 0 })).success).toBe(false);
    expect(ScanDraft.safeParse(line({ quantity: SCAN_MAX_QUANTITY + 1 })).success).toBe(false);
    expect(ScanDraft.safeParse(line({ line_minor: 1.5 })).success).toBe(false);
    expect(ScanDraft.safeParse({ ...draft, tax_minor: -1 }).success).toBe(false);
    expect(ScanDraft.safeParse({ ...draft, extra: 1 }).success).toBe(false);
    expect(ScanDraft.safeParse({ ...draft, currency: 'eur' }).success).toBe(false);
  });
});

describe('scan responses', () => {
  it('reads the four job states', () => {
    expect(ScanJobCreatedResponse.safeParse({ job_id: ID, status: 'queued' }).success).toBe(true);
    expect(ScanJobResponse.safeParse({ job_id: ID, status: 'running' }).success).toBe(true);
    expect(
      ScanJobResponse.safeParse({
        job_id: ID,
        status: 'done',
        draft: {
          currency: 'EUR',
          items: [],
          tax_minor: 0,
          tip_minor: 0,
          discount_minor: 0,
          total_minor: null,
        },
        warnings: [{ code: 'no_items' }, { code: 'total_mismatch', difference_minor: -5 }],
      }).success,
    ).toBe(true);
    expect(
      ScanJobResponse.safeParse({ job_id: ID, status: 'failed', reason: 'timeout' }).success,
    ).toBe(true);
  });

  it('takes a total_mismatch with no difference, and refuses a difference out of range (M5 review, U10)', () => {
    const job = (warning: object) =>
      ScanJobResponse.safeParse({
        job_id: ID,
        status: 'done',
        draft: {
          currency: 'EUR',
          items: [],
          tax_minor: 0,
          tip_minor: 0,
          discount_minor: 0,
          total_minor: 1,
        },
        warnings: [warning],
      }).success;
    expect(job({ code: 'total_mismatch' })).toBe(true);
    expect(job({ code: 'total_mismatch', difference_minor: -MAX_MINOR_AMOUNT })).toBe(true);
    expect(job({ code: 'total_mismatch', difference_minor: -1_999_999_999_999_799 })).toBe(false);
  });

  it('refuses a failed job with free text and an unknown reason', () => {
    expect(
      ScanJobResponse.safeParse({ job_id: ID, status: 'failed', reason: 'because' }).success,
    ).toBe(false);
    expect(
      ScanJobResponse.safeParse({ job_id: ID, status: 'failed', reason: 'timeout', detail: 'x' })
        .success,
    ).toBe(false);
    expect(ScanJobResponse.safeParse({ job_id: 'short', status: 'running' }).success).toBe(false);
  });

  it('reads the capability answer', () => {
    expect(ScanStatusResponse.safeParse({ enabled: false }).success).toBe(true);
    expect(
      ScanStatusResponse.safeParse({
        enabled: true,
        max_image_bytes: 2_097_152,
        max_image_side: 4096,
        scans_per_group_per_day: 20,
      }).success,
    ).toBe(true);
    expect(ScanStatusResponse.safeParse({ enabled: true }).success).toBe(false);
  });
});
