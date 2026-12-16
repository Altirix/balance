import { SCAN_MAX_ITEMS, SCAN_TEXT_MAX_LINES, ScanDraft } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { ReceiptError, receiptDraftFromScan } from '@balance/core';
import { parseReceiptText, type OcrLine } from '../src/index';
import type { ReceiptTextLocale, ReceiptTextResult } from '../src/text/types';

function parse(text: string | readonly string[], currency = 'USD'): ReceiptTextResult {
  const input = typeof text === 'string' ? text : text.join('\n');
  const result = parseReceiptText(input, { currency, locale: 'en' });
  // Every result must be a valid server draft.
  expect(ScanDraft.safeParse(result.draft).success).toBe(true);
  return result;
}

function items(result: ReceiptTextResult) {
  return result.draft.items.map((i) => [i.name, i.quantity, i.unit_minor, i.line_minor]);
}

function codes(result: ReceiptTextResult): string[] {
  return result.warnings.map((w) => w.code);
}

describe('R2 rows and names', () => {
  it('joins a name that wraps onto the price row, once items have started', () => {
    const r = parse(['Burger 9.00', 'Chicken Caesar Salad', 'with Bacon 12.50', 'Total 21.50']);
    expect(items(r)).toEqual([
      ['Burger', 1, null, 900],
      ['Chicken Caesar Salad with Bacon', 1, null, 1250],
    ]);
    expect(r.item_lines).toEqual([[0], [1, 2]]);
  });

  it('joins at most 3 rows into one name', () => {
    const r = parse(['Burger 9.00', 'Mystery', 'Very Long', 'Item Name', 'Here 1.00']);
    expect(r.draft.items[1]?.name).toBe('Very Long Item Name Here');
    expect(codes(r)).toContain('line_unparsed');
  });

  it('joins the first item name when the price row starts in lower case', () => {
    const r = parse(['JOES DINER', 'Chicken caesar', 'salad 12.50', 'Total 12.50']);
    expect(items(r)).toEqual([['Chicken caesar salad', 1, null, 1250]]);
  });

  it('does not join a header line to the first item', () => {
    const r = parse(['JOES DINER', 'Burger 9.00', 'Total 9.00']);
    expect(items(r)).toEqual([['Burger', 1, null, 900]]);
    expect(codes(r)).toEqual([]);
  });

  it('joins after a column header', () => {
    const r = parse(['Qty Description Price', 'Grilled Halloumi', 'Wrap 8.00', 'Total 8.00']);
    expect(items(r)).toEqual([['Grilled Halloumi Wrap', 1, null, 800]]);
  });

  it('adds a modifier row to the item above', () => {
    const r = parse(['Burger 9.00', '+ extra cheese', '- no onions', 'Total 9.00']);
    expect(items(r)).toEqual([['Burger extra cheese no onions', 1, null, 900]]);
  });

  it('marks a name row inside the item list that found no price', () => {
    const r = parse(['Burger 9.00', 'MYSTERY', 'Fries 3.00', 'Total 12.00']);
    expect(items(r)).toEqual([
      ['Burger', 1, null, 900],
      ['MYSTERY Fries', 1, null, 300],
    ]);
    const r2 = parse(['Burger 9.00', 'MYSTERY', '', 'Fries 3.00', 'Total 12.00']);
    expect(r2.warnings).toContainEqual({ code: 'line_unparsed', line: 1 });
  });

  it('pairs a run of names with a run of prices (split columns without boxes)', () => {
    const r = parse(['Margherita', 'Diavola', 'Tiramisu', '9.50', '11.00', '6.50', 'Total 27.00']);
    expect(items(r)).toEqual([
      ['Margherita', 1, null, 950],
      ['Diavola', 1, null, 1100],
      ['Tiramisu', 1, null, 650],
    ]);
    expect(r.item_lines).toEqual([
      [0, 3],
      [1, 4],
      [2, 5],
    ]);
  });

  it('groups lines by box into rows, also on a tilted photo', () => {
    const line = (text: string, x0: number, y0: number, h = 20): OcrLine => ({
      text,
      confidence: 90,
      bbox: { x0, y0, x1: x0 + 10 * text.length, y1: y0 + h },
    });
    const r = parseReceiptText(
      {
        lines: [
          line('Total', 10, 210),
          line('Burger', 10, 100),
          line('Fries', 12, 140),
          line('9.00', 300, 108),
          line('3.00', 300, 147),
          line('12.00', 300, 216),
        ],
      },
      { currency: 'USD', locale: 'en' },
    );
    expect(items(r)).toEqual([
      ['Burger', 1, null, 900],
      ['Fries', 1, null, 300],
    ]);
    expect(r.draft.total_minor).toBe(1200);
    expect(r.item_lines).toEqual([
      [1, 3],
      [2, 4],
    ]);
  });

  it('does not join an all capitals shop name to the first item when their boxes line up', () => {
    const line = (text: string, x0: number, y0: number): OcrLine => ({
      text,
      confidence: 90,
      bbox: { x0, y0, x1: x0 + 10 * text.length, y1: y0 + 56 },
    });
    const r = parseReceiptText(
      {
        lines: [
          line('CORNER CAFE', 50, 50),
          line('Latte', 50, 180),
          line('3.50', 800, 180),
          line('Croissant', 50, 280),
          line('2.75', 800, 280),
          line('TOTAL', 50, 400),
          line('6.25', 800, 400),
        ],
      },
      { currency: 'USD', locale: 'en' },
    );
    expect(items(r)).toEqual([
      ['Latte', 1, null, 350],
      ['Croissant', 1, null, 275],
    ]);
  });

  it('still joins a wrapped name that keeps one style, also before the first item', () => {
    const line = (text: string, x0: number, y0: number): OcrLine => ({
      text,
      confidence: 90,
      bbox: { x0, y0, x1: x0 + 10 * text.length, y1: y0 + 56 },
    });
    const r = parseReceiptText(
      {
        lines: [
          line('CHICKEN CAESAR', 50, 50),
          line('SALAD', 50, 110),
          line('12.50', 800, 110),
          line('TOTAL', 50, 300),
          line('12.50', 800, 300),
        ],
      },
      { currency: 'USD', locale: 'en' },
    );
    expect(items(r)).toEqual([['CHICKEN CAESAR SALAD', 1, null, 1250]]);
  });

  it('falls back to text order when a line has no box', () => {
    const r = parseReceiptText(
      {
        lines: [
          { text: 'Burger 9.00', bbox: { x0: 0, y0: 50, x1: 100, y1: 70 } },
          { text: 'Fries 3.00' },
        ],
      },
      { currency: 'USD', locale: 'en' },
    );
    expect(items(r)).toEqual([
      ['Burger', 1, null, 900],
      ['Fries', 1, null, 300],
    ]);
  });

  it('removes a product code and leader dots from a name', () => {
    const r = parse(['0123456 MILK 1L ....... 1.19', 'Bread ...... 2.45']);
    expect(items(r)).toEqual([
      ['MILK 1L', 1, null, 119],
      ['Bread', 1, null, 245],
    ]);
  });
});

describe('R3 quantities', () => {
  it.each([
    ['2 x Latte 7.00', ['Latte', 2, null, 700]],
    ['2x Latte 7.00', ['Latte', 2, null, 700]],
    ['2 Latte 7.00', ['Latte', 2, null, 700]],
    ['Latte x2 7.00', ['Latte', 2, null, 700]],
    ['Latte 2 x 3.50 7.00', ['Latte', 2, 350, 700]],
    ['Latte 2x3.50 7.00', ['Latte', 2, 350, 700]],
    ['Latte 2 @ 3.50 7.00', ['Latte', 2, 350, 700]],
    ['Latte 3.50 x 2 7.00', ['Latte', 2, 350, 700]],
    ['Latte 2 @ 3.50', ['Latte', 2, 350, 700]],
    ['Latte 3.50 x 2', ['Latte', 2, 350, 700]],
    ['3 x Iced Tea @ 3.25 9.75', ['Iced Tea', 3, 325, 975]],
    ['Latte 2 @ 3.50 each 7.00', ['Latte', 2, 350, 700]],
  ])('%s', (text, expected) => {
    expect(items(parse([text]))).toEqual([expected]);
  });

  it('drops a unit price that does not match the line total', () => {
    expect(items(parse(['Latte 2 x 3.50 7.50']))).toEqual([['Latte', 2, null, 750]]);
  });

  it('reads a quantity row under its name', () => {
    expect(items(parse(['Burger 9.00', 'Orange juice', '2 @ 3.80 7.60']))).toEqual([
      ['Burger', 1, null, 900],
      ['Orange juice', 2, 380, 760],
    ]);
  });

  it('reads a quantity row without a total under its name', () => {
    expect(items(parse(['Burger 9.00', 'Orange juice', '2 @ 3.80']))).toEqual([
      ['Burger', 1, null, 900],
      ['Orange juice', 2, 380, 760],
    ]);
  });

  it('reads a quantity row that repeats the item above', () => {
    expect(items(parse(['Orange juice 7.60', '2 x 3.80']))).toEqual([
      ['Orange juice', 2, 380, 760],
    ]);
    expect(items(parse(['Orange juice 7.60', '2 x 3.80 7.60']))).toEqual([
      ['Orange juice', 2, 380, 760],
    ]);
  });

  it('reads a quantity row above its item', () => {
    expect(items(parse(['Milk 1.00', '2 x 1.50', 'WATER 3.00']))).toEqual([
      ['Milk', 1, null, 100],
      ['WATER', 2, 150, 300],
    ]);
  });

  it('reads quantities with a zero-decimal currency', () => {
    expect(items(parse(['Beer 350 x 2 700'], 'JPY'))).toEqual([['Beer', 2, 350, 700]]);
    expect(items(parse(['Beer x2 700'], 'JPY'))).toEqual([['Beer', 2, null, 700]]);
  });

  it('keeps names that start with a number word', () => {
    expect(items(parse(['7UP 1.50', '12in Pizza 14.00']))).toEqual([
      ['7UP', 1, null, 150],
      ['12in Pizza', 1, null, 1400],
    ]);
  });
});

describe('R4 weights', () => {
  it('reads a weight row with its total under the name', () => {
    expect(items(parse(['Milk 1.00', 'BANANAS', '0.452 kg @ 0.95/kg 0.43']))).toEqual([
      ['Milk', 1, null, 100],
      ['BANANAS', 1, null, 43],
    ]);
  });

  it('computes a weight row without a total (half away from zero)', () => {
    // 0.452 x 2.99 = 1.35148
    expect(items(parse(['Milk 1.00', 'APPLES', '0.452kg x 2.99/kg']))).toEqual([
      ['Milk', 1, null, 100],
      ['APPLES', 1, null, 135],
    ]);
  });

  it('reads a weight inside the item row', () => {
    expect(items(parse(['APPLES 0.452 kg @ 2.99/kg 1.35']))).toEqual([['APPLES', 1, null, 135]]);
    expect(items(parse(['STEAK 1.2lb @ 9.99/lb 11.99']))).toEqual([['STEAK', 1, null, 1199]]);
  });

  it('takes a weight row under an item with the same total as detail', () => {
    expect(items(parse(['APPLES 1.35', '0.452 kg @ 2.99/kg 1.35']))).toEqual([
      ['APPLES', 1, null, 135],
    ]);
  });
});

describe('R5 keyword rows', () => {
  it('reads keywords in any case and with OCR noise', () => {
    const r = parse([
      'Pasta 10.00',
      'SUBT0TAL 10.00',
      'tax 0.80',
      'SERVlCE CHARGE 1.00',
      'T0TAL 11.80',
    ]);
    expect(r.draft).toMatchObject({
      tax_minor: 80,
      tax_included: false,
      service_minor: 100,
      total_minor: 1180,
    });
    expect(codes(r)).toEqual([]);
  });

  it('allows one wrong letter in a long keyword', () => {
    const r = parse(['Pasta 10.00', 'Gratuty 2.00', 'Total 12.00']);
    expect(r.draft.tip_minor).toBe(200);
  });

  it.each([
    'Total items 3 9.00',
    'Total savings 9.00',
    'You saved 9.00',
    'Points balance 9.00',
    'Cash 9.00',
    'Change 9.00',
    'Card 9.00',
    'Visa 9.00',
    'Amount tendered 9.00',
  ])('%s is not an item', (text) => {
    const r = parse(['Pasta 10.00', text]);
    expect(items(r)).toEqual([['Pasta', 1, null, 1000]]);
  });

  it('keeps a keyword word in an item name later in the name', () => {
    expect(items(parse(['Birthday card 3.99']))).toEqual([['Birthday card', 1, null, 399]]);
  });

  it('takes the largest total, the last of equals', () => {
    const r = parse(['Pasta 10.00', 'Total 10.00', 'Tip 2.00', 'Total 12.00', 'Visa 12.00']);
    expect(r.draft).toMatchObject({ tip_minor: 200, total_minor: 1200 });
    expect(codes(r)).toEqual([]);
    // A total read with an O for a 0 is still read.
    expect(parse(['Pasta 10.00', 'Total 1O.00']).draft.total_minor).toBe(1000);
  });

  it('ignores extras below the chosen total, except a tax row when none is above', () => {
    const r = parse(['Pasta 10.00', 'Total 10.00', 'VAT incl 1.67', 'Tip 5.00']);
    expect(r.draft).toMatchObject({ tax_minor: 167, tax_included: true, tip_minor: 0 });
  });

  it('reads a keyword with its amount on the next row', () => {
    const r = parse(['Pasta 10.00', 'TOTAL', '10.00']);
    expect(r.draft.total_minor).toBe(1000);
    expect(items(r)).toEqual([['Pasta', 1, null, 1000]]);
  });

  it('reads balance due and amount due as totals', () => {
    expect(parse(['Pasta 10.00', 'Balance due 10.00']).draft.total_minor).toBe(1000);
    expect(parse(['Pasta 10.00', 'Amount due 10.00']).draft.total_minor).toBe(1000);
  });

  it('marks item rows below a total or a payment row as unparsed', () => {
    const r = parse(['Pasta 10.00', 'Total 10.00', 'Mystery 4.00']);
    expect(items(r)).toEqual([['Pasta', 1, null, 1000]]);
    expect(r.warnings).toContainEqual({ code: 'line_unparsed', line: 2 });
  });

  it('reads discounts: keywords, negative lines, trailing minus, coupons', () => {
    const r = parse([
      'Eggs 5.00',
      'Member savings -1.00',
      'Jam 3.00',
      'Coupon 0.50-',
      'Bread 2.00',
      '-0.25',
      'Promo (0.25)',
      'Total 8.00',
    ]);
    // Each discount is a coupon of the item above it.
    expect(r.draft.items.map((i) => [i.name, i.line_minor, i.coupon_minor])).toEqual([
      ['Eggs', 500, 100],
      ['Jam', 300, 50],
      ['Bread', 200, 50],
    ]);
    expect(r.draft.discount_minor).toBe(0);
    expect(codes(r)).toEqual([]);
  });

  it('takes a negative line under an item as its coupon', () => {
    const r = parse(['Eggs 5.00', 'Meal deal -1.00', 'Total 4.00']);
    expect(r.draft.items[0]?.coupon_minor).toBe(100);
    expect(codes(r)).toEqual([]);
  });

  it('reads a discount of the whole receipt under the subtotal', () => {
    const r = parse(['Eggs 5.00', 'Subtotal 5.00', 'Store coupon 1.00-', 'Total 4.00']);
    expect(r.draft.discount_minor).toBe(100);
    expect(codes(r)).toEqual([]);
  });

  it('ignores a discount summary under discount rows', () => {
    const r = parse(['Eggs 5.00', 'Discount -1.00', 'Total discount 1.00', 'Total 4.00']);
    expect(r.draft.items[0]?.coupon_minor).toBe(100);
    expect(r.draft.discount_minor).toBe(0);
    const alone = parse(['Eggs 5.00', 'Total discount 1.00', 'Total 4.00']);
    expect(alone.draft.discount_minor).toBe(100);
  });
});

describe('R6 tips', () => {
  it('ignores a block of suggested tips and percent-only rows', () => {
    const r = parse([
      'Pasta 10.00',
      'Total 10.00',
      'Suggested tip:',
      '15% = 1.50',
      'Tip 18% 1.80',
      '20% 2.00',
    ]);
    expect(r.draft).toMatchObject({ tip_minor: 0, total_minor: 1000 });
    expect(codes(r)).toEqual([]);
  });

  it('counts a tip or gratuity row', () => {
    const r = parse(['Pasta 10.00', 'Gratuity 18% 1.80', 'Total 11.80']);
    expect(r.draft.tip_minor).toBe(180);
    expect(codes(r)).toEqual([]);
  });
});

describe('R7 header and footer noise', () => {
  it('makes no item and no warning from a header and footer', () => {
    const r = parse([
      'CORNER CAFE',
      '12 High Street, Leeds',
      'Tel: 0113 496 0000',
      'VAT No: GB 123 4567 89',
      '05/12/2026 10:42',
      'Table 4  Server: Sam',
      'Latte 3.20',
      'Total 3.20',
      'Card **** **** **** 1234',
      'Auth code 123456',
      'You earned 32 points',
      'www.cornercafe.example',
      'Thank you!',
    ]);
    expect(items(r)).toEqual([['Latte', 1, null, 320]]);
    expect(codes(r)).toEqual([]);
  });
});

describe('R8 VAT summary table', () => {
  it('keeps the table out of the items and takes its VAT', () => {
    const r = parse(
      [
        'Tea 1.20 A',
        'Cake 2.40 A',
        'Total 3.60',
        'VAT Rate Net VAT Gross',
        'A 20% 3.00 0.60 3.60',
        'Total 3.00 0.60 3.60',
      ],
      'GBP',
    );
    expect(items(r)).toEqual([
      ['Tea', 1, null, 120],
      ['Cake', 1, null, 240],
    ]);
    expect(r.draft).toMatchObject({ tax_minor: 60, tax_included: true, total_minor: 360 });
    expect(codes(r)).toEqual([]);
  });

  it('reads a table without a header when rows hold a percent and three amounts', () => {
    const r = parse(['Tea 1.20', 'Total 1.20', 'S 20.00% 1.00 0.20 1.20'], 'GBP');
    expect(r.draft).toMatchObject({ tax_minor: 20, tax_included: true });
  });
});

describe('R9 sum check and tax', () => {
  it('tells tax added on top from the sums', () => {
    const r = parse(['Pasta 10.00', 'Tax 0.80', 'Total 10.80']);
    expect(r.draft.tax_included).toBe(false);
    expect(codes(r)).toEqual([]);
  });

  it('tells tax included from the sums', () => {
    const r = parse(['Pasta 10.00', 'Total 10.00', 'VAT 1.67']);
    expect(r.draft.tax_included).toBe(true);
  });

  it('warns on a mismatch with the difference, never fails', () => {
    const r = parse(['Pasta 10.00', 'Salad 4.00', 'Total 15.00']);
    expect(r.warnings).toContainEqual({ code: 'total_mismatch', difference_minor: 100 });
  });

  it('warns when the tax cannot be placed', () => {
    const r = parse(['Pasta 10.00', 'Tax 0.80', 'Total 12.00']);
    expect(codes(r)).toEqual(['tax_included_unknown', 'total_mismatch']);
    // A tax row that says it is included places the tax when the sums do not.
    const hinted = parse(['Pasta 10.00', 'VAT incl 0.80', 'Total 12.00']);
    expect(hinted.draft.tax_included).toBe(true);
    expect(codes(hinted)).toEqual(['total_mismatch']);
  });

  it('uses the subtotal to place the tax when an item was missed', () => {
    const r = parse(['Pasta 10.00', 'Subtotal 12.00', 'Tax 0.96', 'Total 12.96']);
    expect(r.draft.tax_included).toBe(false);
    expect(r.warnings).toContainEqual({ code: 'total_mismatch', difference_minor: 200 });
    expect(r.warnings).toContainEqual({ code: 'subtotal_mismatch', difference_minor: 200 });
  });

  it('warns when the total is missing or there are no items', () => {
    expect(codes(parse(['Pasta 10.00']))).toEqual(['total_missing']);
    expect(codes(parse(['Thank you']))).toEqual(['no_items', 'total_missing']);
  });

  it('D5: a receipt with a total and no item lines is one line of its total', () => {
    const r = parse(['Total 10.00']);
    expect(r.draft.items).toEqual([
      { name: 'Total', quantity: 1, unit_minor: null, line_minor: 1000 },
    ]);
    expect(codes(r)).toEqual([]);
  });

  it('warns when a printed currency code differs', () => {
    const r = parse(['Pasta EUR 10.00', 'Total EUR 10.00']);
    expect(codes(r)).toEqual(['currency_differs']);
    expect(r.draft.currency).toBe('USD');
    expect(codes(parse(['Pasta 10.00 USD', 'Total USD 10.00']))).toEqual([]);
  });

  it('reads three-decimal currencies', () => {
    const r = parse(['Shawarma 1.250', 'Juice 0.750', 'Total 2.000'], 'KWD');
    expect(items(r)).toEqual([
      ['Shawarma', 1, null, 1250],
      ['Juice', 1, null, 750],
    ]);
    expect(r.draft.total_minor).toBe(2000);
  });
});

describe('confidence', () => {
  it('warns on low confidence lines and lists the lines to check', () => {
    const r = parseReceiptText(
      {
        lines: [
          { text: 'Burger 9.00', confidence: 95 },
          { text: 'Fries 3.0O', confidence: 80 },
          { text: 'Soda 2.00', confidence: 41.6 },
          { text: 'Total 14.00', confidence: 90 },
        ],
      },
      { currency: 'USD', locale: 'en' },
    );
    expect(r.warnings).toEqual([
      { code: 'amount_corrected', index: 1, line: 1 },
      { code: 'low_confidence', index: 2, line: 2 },
    ]);
    expect(r.confidence).toEqual({
      // The mean of the item lines: 95, 80 and 41.6.
      mean: 72,
      low_lines: [2],
      check_items: [1, 2],
      check_lines: [1, 2],
    });
  });

  it('has a null mean without confidences', () => {
    expect(parse(['Burger 9.00']).confidence.mean).toBeNull();
  });
});

describe('hostile input', () => {
  it('strips control and format characters and keeps names as plain text', () => {
    const r = parse(['Bur\u0000ger‮​ 9.00', '<img src=x onerror=alert(1)> 1.00']);
    expect(items(r)).toEqual([
      ['Bur ger', 1, null, 900],
      ['<img src=x onerror=alert(1)>', 1, null, 100],
    ]);
  });

  it('caps lines, line length, and items', () => {
    const many = Array.from({ length: SCAN_TEXT_MAX_LINES + 5 }, (_, i) => `Item${i} 1.00`);
    const r = parse(many);
    expect(r.draft.items).toHaveLength(SCAN_MAX_ITEMS);
    expect(codes(r)).toContain('items_truncated');
    expect(codes(r)).toContain('input_truncated');
    const long = parse([`${'A'.repeat(5_000)} 1.00`]);
    expect(codes(long)).toContain('input_truncated');
    expect(long.draft.items).toEqual([]);
  });

  it('never throws on values of the wrong type', () => {
    const bad = [
      { lines: null },
      { lines: [null, 5, 'text', { text: 7 }, { text: 'Tea 1.00', confidence: Number.NaN }] },
      { lines: [{ text: 'Tea 1.00', bbox: { x0: Number.NaN, y0: 0, x1: 1, y1: 1 } }] },
      { lines: [{ text: 'Tea 1.00', bbox: { x0: 5, y0: 9, x1: 1, y1: 1 } }] },
      {},
    ];
    for (const input of bad) {
      const r = parseReceiptText(input as never, { currency: 'USD', locale: 'en' });
      expect(ScanDraft.safeParse(r.draft).success).toBe(true);
    }
  });

  it('throws only for an unknown currency option', () => {
    expect(() => parseReceiptText('Tea 1.00', { currency: 'XYZ', locale: 'en' })).toThrow(
      ReceiptError,
    );
  });
});

describe('locale and review', () => {
  it('falls back to English for an unknown one', () => {
    const r = parseReceiptText('Tea 1.00\nTotal 1.00', {
      currency: 'USD',
      locale: 'xx' as ReceiptTextLocale,
    });
    expect(r.draft.total_minor).toBe(100);
  });

  it('gives a draft that the review step reads', () => {
    const r = parse(['Pasta 10.00', 'Salad 4.00', 'Tax 1.12', 'Tip 3.00', 'Total 18.12']);
    let n = 0;
    const draft = receiptDraftFromScan(r.draft, {
      newItemId: () => `0190c000-0000-7000-8000-${String((n += 1)).padStart(12, '0')}`,
    });
    expect(draft.lines.map((l) => l.price)).toEqual([1000, 400]);
    expect(draft).toMatchObject({ tax: 112, tip: 300, statedTotal: 1812, tax_included: false });
  });
});

describe('worked example of 04 Algorithms section 3.10', () => {
  it('gives the draft of the doc', () => {
    const r = parse([
      'CORNER CAFE',
      '12 High Street',
      '2 x Latte              7.00',
      'Blueberry muffin       3.25',
      'Orange juice',
      '  2 @ 2.50             5.00',
      'Member discount       -1.00',
      'Subtotal              14.25',
      'Tax 8%                 1.14',
      'TOTAL                 15.39',
      'VISA                  15.39',
    ]);
    expect(r.draft).toEqual({
      currency: 'USD',
      items: [
        { name: 'Latte', quantity: 2, unit_minor: null, line_minor: 700 },
        { name: 'Blueberry muffin', quantity: 1, unit_minor: null, line_minor: 325 },
        // The member discount under it is its coupon.
        { name: 'Orange juice', quantity: 2, unit_minor: 250, line_minor: 500, coupon_minor: 100 },
      ],
      tax_minor: 114,
      tax_included: false,
      tip_minor: 0,
      discount_minor: 0,
      total_minor: 1539,
    });
    expect(r.warnings).toEqual([]);
    expect(r.item_lines).toEqual([[2], [3], [4, 5, 6]]);
  });
});
