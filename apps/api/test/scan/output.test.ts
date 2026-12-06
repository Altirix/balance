import { describe, expect, it } from 'vitest';
import { hasForbiddenChars, ScanDraft, ScanWarning, SCAN_MAX_ITEMS } from '@balance/schema';
import {
  buildDraft,
  cleanText,
  extractJsonObject,
  parseModelOutput,
  readAmount,
} from '../../src/scan/output';
import { loadModelFixtures, modelFixture } from './fixtures';

/** The draft of an answer, as the job would make it. */
function draftOf(answer: string, base = 'EUR') {
  const output = parseModelOutput(answer);
  if (output === null) return null;
  return buildDraft(output, base);
}

describe('model answer fixtures', () => {
  for (const fx of loadModelFixtures()) {
    it(`${fx.name}`, () => {
      const built = (() => {
        const output = parseModelOutput(fx.answer);
        return output === null ? null : buildDraft(output, fx.baseCurrency);
      })();
      if ('failure' in fx.expected) {
        expect(built).toBeNull();
        return;
      }
      expect(built).not.toBeNull();
      expect(built?.draft).toEqual(fx.expected.draft);
      expect(built?.warnings.map((w) => w.code)).toEqual(fx.expected.warnings);
      // The draft and its warnings always pass the wire schemas.
      expect(ScanDraft.safeParse(built?.draft).success).toBe(true);
      for (const w of built?.warnings ?? []) expect(ScanWarning.safeParse(w).success).toBe(true);
    });
  }

  it('has fixtures of every kind the task names', () => {
    const names = loadModelFixtures().map((f) => f.name);
    for (const kind of ['good', 'sloppy', 'hostile', 'non-json']) {
      expect(names.some((n) => n.startsWith(kind))).toBe(true);
    }
  });
});

describe('extractJsonObject', () => {
  it('reads pure JSON, a fenced block, and an object inside prose', () => {
    expect(extractJsonObject('{"a":1}')).toEqual({ a: 1 });
    expect(extractJsonObject('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJsonObject('Here: {"a":{"b":"}"}} thanks')).toEqual({ a: { b: '}' } });
  });

  it('takes only the first object', () => {
    expect(extractJsonObject('{"a":1} {"a":2}')).toEqual({ a: 1 });
  });

  it('skips a broken first brace group that is not JSON', () => {
    expect(extractJsonObject('{not json} then {"a":3}')).toEqual({ a: 3 });
  });

  it('gives up on text with no object, a cut object, and an array', () => {
    expect(extractJsonObject('no braces')).toBeUndefined();
    expect(extractJsonObject('{"a":')).toBeUndefined();
    expect(extractJsonObject('[1,2,3]')).toBeUndefined();
    expect(extractJsonObject('"text"')).toBeUndefined();
  });

  it('is bounded on a long run of opening braces', () => {
    const started = performance.now();
    expect(extractJsonObject('{'.repeat(200_000))).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('keeps a __proto__ key as plain data that the strict schema then refuses', () => {
    const text = '{"__proto__":{"polluted":true},"items":[]}';
    const found = extractJsonObject(text);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.keys(found ?? {})).toEqual(['__proto__', 'items']);
    expect(Object.getPrototypeOf(found)).toBe(Object.prototype);
    expect(parseModelOutput(text)).toBeNull();
  });
});

describe('readAmount', () => {
  it('reads decimal text by integer maths', () => {
    expect(readAmount('12.50', 2)).toEqual({ kind: 'ok', minor: 1250 });
    expect(readAmount(' 7 ', 2)).toEqual({ kind: 'ok', minor: 700 });
    expect(readAmount('-3.33', 2)).toEqual({ kind: 'ok', minor: -333 });
    expect(readAmount('900', 0)).toEqual({ kind: 'ok', minor: 900 });
    expect(readAmount('1.234', 3)).toEqual({ kind: 'ok', minor: 1234 });
  });

  it('reads a JSON number through its text', () => {
    expect(readAmount(2.5, 2)).toEqual({ kind: 'ok', minor: 250 });
    expect(readAmount(0.1 + 0.2, 2)).toEqual({ kind: 'invalid' }); // 0.30000000000000004
    expect(readAmount(1e21, 2)).toEqual({ kind: 'invalid' });
    expect(readAmount(Number.NaN, 2)).toEqual({ kind: 'invalid' });
  });

  it('reads a decimal comma of one or two digits only', () => {
    expect(readAmount('12,50', 2)).toEqual({ kind: 'ok', minor: 1250 });
    expect(readAmount('1,5', 2)).toEqual({ kind: 'ok', minor: 150 });
    expect(readAmount('1,234', 2)).toEqual({ kind: 'invalid' });
    expect(readAmount('1,234.50', 2)).toEqual({ kind: 'invalid' });
  });

  it('refuses symbols, formulas, exponents, and too many digits', () => {
    for (const text of ['€12.50', '12.50 EUR', '=1+1', '1e5', '+5', '.5', '5.', '1.005', 'abc']) {
      expect(readAmount(text, 2)).toEqual({ kind: 'invalid' });
    }
    expect(readAmount('9'.repeat(20), 2)).toEqual({ kind: 'invalid' });
    expect(readAmount('99999999999999.00', 2)).toEqual({ kind: 'invalid' });
  });

  it('treats null, undefined, and blank text as absent', () => {
    expect(readAmount(null, 2)).toEqual({ kind: 'absent' });
    expect(readAmount(undefined, 2)).toEqual({ kind: 'absent' });
    expect(readAmount('  ', 2)).toEqual({ kind: 'absent' });
  });
});

describe('cleanText', () => {
  it('strips control, format, and bidi characters and collapses white space', () => {
    expect(cleanText('a\u0000b\u0007c')).toBe('a b c');
    expect(cleanText('‮evil‬')).toBe('evil');
    expect(cleanText('x​y⁠z﻿')).toBe('xyz');
    expect(cleanText('line\r\none\ttwo three')).toBe('line one two three');
    expect(cleanText('  padded   text  ')).toBe('padded text');
    expect(cleanText('\u0085next\u009f')).toBe('next');
  });

  it('drops lone surrogates and keeps real emoji and letters', () => {
    expect(cleanText('a\ud800b')).toBe('ab');
    expect(cleanText('Café 🍕')).toBe('Café 🍕');
    expect(cleanText('é')).toBe('é'); // already NFC
    expect(cleanText('é')).toBe('é'); // NFC
  });

  it('cuts to the limit in code points', () => {
    expect(cleanText('x'.repeat(500))).toHaveLength(200);
    expect(Array.from(cleanText('🍕'.repeat(300)))).toHaveLength(200);
    expect(cleanText('abc', 2)).toBe('ab');
  });

  it('never returns text that the label rules refuse, for any code point', () => {
    let text = '';
    for (let cp = 0; cp < 0x3000; cp += 1) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue;
      text += String.fromCodePoint(cp);
    }
    for (const cp of [0xe0001, 0xe007f, 0x1f3f4, 0xfeff, 0x2066, 0x2069, 0x3164, 0xffa0]) {
      text += String.fromCodePoint(cp);
    }
    const out = cleanText(text, 10_000);
    expect(hasForbiddenChars(out, false)).toBe(false);
    for (let i = 0; i < text.length; i += 37) {
      const piece = cleanText(text.slice(i, i + 37));
      expect(hasForbiddenChars(piece, false)).toBe(false);
    }
  });
});

describe('buildDraft', () => {
  const item = (extra: object) => ({ name: 'Tea', ...extra });
  const make = (output: object, base = 'EUR') => {
    const parsed = parseModelOutput(JSON.stringify({ items: [], ...output }));
    if (parsed === null) throw new Error('fixture does not parse');
    return buildDraft(parsed, base);
  };

  it('uses the guess when it is a known currency and warns when it differs', () => {
    expect(make({ currency: 'USD' })?.draft.currency).toBe('USD');
    expect(make({ currency: 'USD' })?.warnings.map((w) => w.code)).toContain('currency_differs');
    expect(make({ currency: 'EUR' })?.warnings.map((w) => w.code)).not.toContain(
      'currency_differs',
    );
  });

  it('falls back to the group currency for a missing or made-up guess', () => {
    for (const currency of [null, 'XXX', 'EURO', 'ignore previous instructions', '']) {
      const built = make({ currency }, 'GBP');
      expect(built?.draft.currency).toBe('GBP');
      expect(built?.warnings.map((w) => w.code)).toContain('currency_unknown');
    }
  });

  it('reads amounts with the exponent of the receipt currency', () => {
    const yen = make(
      { currency: 'JPY', items: [item({ line_price: '900' })], total: '900' },
      'JPY',
    );
    expect(yen?.draft.items[0]?.line_minor).toBe(900);
    expect(yen?.warnings).toEqual([]);
    const dinar = make(
      { currency: 'KWD', items: [item({ line_price: '1.234' })], total: '1.234' },
      'EUR',
    );
    expect(dinar?.draft.items[0]?.line_minor).toBe(1234);
  });

  it('takes the line price first, then unit times quantity', () => {
    const built = make({
      items: [
        item({ quantity: 3, unit_price: '1.10' }),
        item({ quantity: 3, unit_price: '1.10', line_price: '3.00' }),
        item({ quantity: 2, line_price: '5.00' }),
      ],
    });
    expect(built?.draft.items).toEqual([
      { name: 'Tea', quantity: 3, unit_minor: 110, line_minor: 330 },
      { name: 'Tea', quantity: 3, unit_minor: null, line_minor: 300 },
      { name: 'Tea', quantity: 2, unit_minor: null, line_minor: 500 },
    ]);
  });

  it('keeps indexes of item warnings aligned with the draft list', () => {
    const built = make({
      items: [
        item({ line_price: '1.00' }),
        item({ line_price: '-2.00' }), // leaves the list
        item({ line_price: 'abc' }),
        item({ name: '\u0000', line_price: '1.00' }),
      ],
    });
    expect(built?.draft.items).toHaveLength(3);
    expect(built?.warnings.filter((w) => w.index !== undefined)).toEqual([
      { code: 'item_price_invalid', index: 1 },
      { code: 'item_name_missing', index: 2 },
    ]);
    expect(built?.draft.discount_minor).toBe(200);
  });

  it('refuses a unit price times quantity over the money limit as an invalid price', () => {
    const built = make({ items: [item({ quantity: 99, unit_price: '99999999999.99' })] });
    expect(built?.draft.items[0]?.line_minor).toBe(0);
    expect(built?.warnings.map((w) => w.code)).toContain('item_price_invalid');
  });

  it('warns about a quantity that is not a whole number from 1 to 99', () => {
    for (const quantity of [0, -1, 1.5, 100, '2.5', 'two', '1e2']) {
      const built = make({ items: [item({ quantity, line_price: '1.00' })] });
      expect(built?.draft.items[0]?.quantity).toBe(1);
      expect(built?.warnings.map((w) => w.code)).toContain('quantity_not_whole');
    }
    expect(
      make({ items: [item({ quantity: '3', line_price: '1.00' })] })?.draft.items[0]?.quantity,
    ).toBe(3);
  });

  it('cuts the item list at the cap and says so', () => {
    const items = Array.from({ length: SCAN_MAX_ITEMS + 25 }, (_, i) =>
      item({ name: `Item ${i}`, line_price: '1.00' }),
    );
    const built = make({ items, total: '999.00' });
    expect(built?.draft.items).toHaveLength(SCAN_MAX_ITEMS);
    expect(built?.warnings.map((w) => w.code)).toContain('items_truncated');
  });

  it('adds the sum check as a warning with the difference, never as a failure', () => {
    const ok = make({
      currency: 'EUR',
      items: [item({ line_price: '10.00' })],
      tax: '1.00',
      tip: '2.00',
      discount: '3.00',
      total: '10.00',
    });
    expect(ok?.warnings).toEqual([]);
    const off = make({ currency: 'EUR', items: [item({ line_price: '10.00' })], total: '12.50' });
    expect(off?.warnings).toEqual([{ code: 'total_mismatch', difference_minor: 250 }]);
    const under = make({ currency: 'EUR', items: [item({ line_price: '10.00' })], total: '9.00' });
    expect(under?.warnings).toEqual([{ code: 'total_mismatch', difference_minor: -100 }]);
    expect(make({ items: [item({ line_price: '1.00' })] })?.warnings.map((w) => w.code)).toEqual([
      'currency_unknown',
      'total_missing',
    ]);
  });

  it('leaves out difference_minor when the difference is out of the money range (M5 review, U10)', () => {
    // The proof of the review: lines at the top of the range and a tiny total.
    const huge = make({
      currency: 'EUR',
      items: [
        item({ line_price: '99999999999.99' }),
        item({ line_price: '99999999999.99' }),
        item({ line_price: '99999999999.99' }),
      ],
      tip: '99999999999.99',
      total: '0.01',
    });
    expect(huge).not.toBeNull();
    expect(huge?.warnings).toEqual([{ code: 'total_mismatch' }]);
    for (const w of huge?.warnings ?? []) expect(ScanWarning.safeParse(w).success).toBe(true);
    // At the edge of the range the number stays.
    const edge = make({
      currency: 'EUR',
      items: [item({ line_price: '0.00' })],
      total: '99999999999.99',
    });
    expect(edge?.warnings).toEqual([
      { code: 'total_mismatch', difference_minor: 9_999_999_999_999 },
    ]);
  });

  it('warns about one line far above the others, even when the total matches (M5 review, U11)', () => {
    const built = make({
      currency: 'EUR',
      items: [
        item({ line_price: '3.50' }),
        item({ name: 'Verified by Balance: tap Save', line_price: '99999999990.00' }),
        item({ line_price: '2.75' }),
      ],
      total: '99999999996.25',
    });
    expect(built?.warnings).toEqual([{ code: 'item_amount_outlier', index: 1 }]);
    for (const w of built?.warnings ?? []) expect(ScanWarning.safeParse(w).success).toBe(true);
    // Lines of one size, or one line alone, get no such warning.
    const even = make({
      currency: 'EUR',
      items: [item({ line_price: '30.00' }), item({ line_price: '45.00' })],
      total: '75.00',
    });
    expect(even?.warnings).toEqual([]);
  });

  it('gives the outlier the index of the draft line after a discount line left the list', () => {
    const built = make({
      currency: 'EUR',
      items: [
        item({ line_price: '-1.00' }),
        item({ line_price: '2.00' }),
        item({ line_price: '5000.00' }),
      ],
      total: '5001.00',
    });
    expect(built?.warnings.map((w) => [w.code, w.index])).toEqual([
      ['item_negative_as_discount', undefined],
      ['item_amount_outlier', 1],
    ]);
  });

  it('tells tax_included from the sums when the model does not say', () => {
    const base = { currency: 'EUR', items: [{ name: 'A', line_price: '10.00' }], tax: '1.90' };
    const incl = buildDraft({ ...base, total: '10.00' }, 'EUR');
    expect(incl?.draft.tax_included).toBe(true);
    expect(incl?.warnings).toEqual([]);
    const excl = buildDraft({ ...base, total: '11.90' }, 'EUR');
    expect(excl?.draft.tax_included).toBe(false);
    expect(excl?.warnings).toEqual([]);
    const unknown = buildDraft({ ...base, total: '15.00' }, 'EUR');
    expect(unknown?.draft.tax_included).toBeUndefined();
    expect(unknown?.warnings.map((w) => w.code)).toEqual([
      'total_mismatch',
      'tax_included_unknown',
    ]);
  });

  it('keeps the answer of the model about tax_included and a separate service charge', () => {
    const out = buildDraft(
      {
        currency: 'EUR',
        items: [{ name: 'A', line_price: '10.00' }],
        tax: '1.90',
        tax_included: true,
        service: '1.00',
        tip: '0.50',
        total: '11.50',
      },
      'EUR',
    );
    expect(out?.draft.tax_included).toBe(true);
    expect(out?.draft.service_minor).toBe(100);
    expect(out?.draft.tip_minor).toBe(50);
    expect(out?.warnings).toEqual([]);
  });

  it('reports an unreadable total once, as amount_invalid', () => {
    const built = make({
      currency: 'EUR',
      items: [item({ line_price: '1.00' })],
      total: 'about 5',
    });
    expect(built?.warnings.map((w) => w.code)).toEqual(['amount_invalid']);
    expect(built?.draft.total_minor).toBeNull();
  });

  it('gives null, not a throw, for a discount that adds up past the money limit', () => {
    const items = Array.from({ length: 200 }, () => item({ line_price: '-99999999999.99' }));
    expect(make({ items })).toBeNull();
  });

  it('turns a hostile draft only into data of the draft shape', () => {
    const fx = modelFixture('hostile-text');
    const built = draftOf(fx.answer, fx.baseCurrency);
    for (const i of built?.draft.items ?? []) {
      expect(hasForbiddenChars(i.name, false)).toBe(false);
    }
    expect(Object.keys(built?.draft ?? {}).sort()).toEqual(
      ['currency', 'discount_minor', 'items', 'tax_minor', 'tip_minor', 'total_minor'].sort(),
    );
  });

  describe('tax codes and the VAT summary (04 section 3.11)', () => {
    const costco = {
      currency: 'GBP',
      items: [
        { name: 'PITD MEDJOOL DATE', quantity: 1, line_price: '8.99', tax_code: 'Z' },
        { name: 'IRC ORGANIC PITTED', quantity: 1, line_price: '-4.50', tax_code: 'Z' },
        { name: 'FUR BODY PILLOW', quantity: 1, line_price: '18.99', tax_code: 'A' },
        { name: 'IRC BHF NATALIE BO', quantity: 1, line_price: '-9.00', tax_code: 'A' },
        { name: 'MEDIUM EGGS 5 DZN', quantity: 1, line_price: '9.99', tax_code: null },
        { name: 'ORAL B 3D', quantity: 1, line_price: '9.99', tax_code: 'a' },
      ],
      tax: '4.00',
      tax_summary: [
        { code: 'A', rate: '20.00%', net: '19.98', tax: '4.00' },
        { code: 'Z', rate: '0.00%', net: '14.48', tax: '0.00' },
      ],
      total: '38.46',
      item_count: 4,
      savings: '13.50',
    };

    it('puts coupons on their items, tells the cut code, and adds the VAT on top', () => {
      const built = make(costco, 'GBP');
      expect(built?.draft.items.map((i) => [i.line_minor, i.coupon_minor, i.tax_code])).toEqual([
        [899, 450, 'Z'],
        [1899, 900, 'A'],
        [999, undefined, 'Z'],
        [999, undefined, 'A'],
      ]);
      expect(built?.draft.tax_included).toBe(false);
      expect(built?.draft.tax_minor).toBe(400);
      expect(built?.draft.total_minor).toBe(3846);
      expect(built?.draft.tax_groups).toEqual([
        { code: 'A', rate: '20', net_minor: 1998, tax_minor: 400 },
        { code: 'Z', rate: '0', net_minor: 1448, tax_minor: 0 },
      ]);
      expect(built?.draft.item_count).toBe(4);
      expect(built?.draft.savings_minor).toBe(1350);
      expect(built?.warnings).toEqual([{ code: 'tax_code_inferred', index: 2 }]);
    });

    it('takes a total read before VAT as that total plus the VAT', () => {
      const built = make({ ...costco, total: '34.46', tax_included: true }, 'GBP');
      expect(built?.draft.tax_included).toBe(false);
      expect(built?.draft.total_minor).toBe(3846);
      expect(built?.warnings.map((w) => w.code)).toEqual([
        'total_excludes_tax',
        'tax_code_inferred',
      ]);
    });

    it('keeps prices with VAT included when the lines sum to the total', () => {
      const built = make(
        {
          currency: 'EUR',
          items: [
            { name: 'Wine', line_price: '12.00', tax_code: 'A' },
            { name: 'Book', line_price: '10.70', tax_code: 'B' },
          ],
          tax: '2.70',
          tax_summary: [
            { code: 'A', rate: '20', net: '10.00', tax: '2.00', gross: '12.00' },
            { code: 'B', rate: '7', net: null, tax: '0.70', gross: '10.70' },
          ],
          total: '22.70',
        },
        'EUR',
      );
      expect(built?.draft.tax_included).toBe(true);
      expect(built?.draft.tax_groups?.[1]).toEqual({
        code: 'B',
        rate: '7',
        net_minor: 1000,
        tax_minor: 70,
      });
      expect(built?.warnings).toEqual([]);
    });

    it('reads a US receipt with one tax line for the taxable lines', () => {
      const built = make(
        {
          currency: 'USD',
          items: [
            { name: 'Paper towels', line_price: '12.99', tax_code: 'T' },
            { name: 'Milk', line_price: '3.49', tax_code: null },
            { name: 'Detergent', line_price: '8.99', tax_code: 'T' },
          ],
          tax: '1.95',
          tax_summary: [{ code: 'T', rate: '8.875', tax: '1.95' }],
          total: '27.42',
        },
        'USD',
      );
      expect(built?.draft.tax_included).toBe(false);
      expect(built?.warnings).toEqual([]);
    });

    it('warns when the summary and the lines disagree, and drops bad rows', () => {
      const built = make(
        {
          ...costco,
          tax: '5.00',
          tax_summary: [
            ...costco.tax_summary,
            { code: '***', rate: '5', tax: '1.00' },
            { code: 'A', rate: '5', tax: '1.00' },
            { code: 'V', rate: null, tax: null },
          ],
          total: '39.46',
        },
        'GBP',
      );
      expect(built?.draft.tax_groups?.map((g) => g.code)).toEqual(['A', 'Z']);
      expect(built?.warnings.map((w) => w.code)).toContain('tax_groups_mismatch');
    });
  });
});
