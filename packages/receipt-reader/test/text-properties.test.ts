import { SCAN_TEXT_MAX_LINE_LENGTH, SCAN_TEXT_MAX_LINES, ScanDraft } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { currencyExponent } from '@balance/core';
import { parseReceiptText, type OcrLine } from '../src/index';
import { fcParams } from '../../core/test/support/fc-config';

/*
 * Property tests of the receipt text parser (D33): a random receipt rendered to text in a few
 * layouts, with OCR noise from the tolerated classes, reads back to the same items and total.
 */

const NOUNS = ['Burger', 'Fries', 'Salad', 'Pasta', 'Latte', 'Bagel', 'Soup', 'Pizza', 'Muffin'];
const MORE = ['Noodles', 'Curry', 'Risotto', 'Lemonade', 'Brownie', 'Omelette', 'Pancakes'];
const ADJECTIVES = ['Large', 'Small', 'Hot', 'Iced', 'Green', 'Spicy', 'Classic', 'Vegan'];

const CURRENCIES = ['USD', 'GBP', 'EUR', 'JPY', 'KWD'] as const;

interface Item {
  name: string;
  quantity: number;
  unit: number;
}

interface Receipt {
  currency: (typeof CURRENCIES)[number];
  items: Item[];
  tax: number;
  tip: number;
}

const itemArb = fc.record({
  name: fc
    .tuple(fc.constantFrom(...ADJECTIVES), fc.constantFrom(...NOUNS, ...MORE))
    .map(([a, n]) => `${a} ${n}`),
  quantity: fc.integer({ min: 1, max: 5 }),
  unit: fc.integer({ min: 1, max: 99_999 }),
});

const receiptArb: fc.Arbitrary<Receipt> = fc.record({
  currency: fc.constantFrom(...CURRENCIES),
  items: fc.array(itemArb, { minLength: 1, maxLength: 12 }),
  tax: fc.integer({ min: 0, max: 50_000 }),
  tip: fc.integer({ min: 0, max: 50_000 }),
});

/** Noise of the tolerated classes for one amount. */
interface Noise {
  symbol: boolean;
  flag: boolean;
  confuse: number | null;
  straySpace: boolean;
  comma: boolean;
  grouping: boolean;
}

const noiseArb: fc.Arbitrary<Noise> = fc.record({
  symbol: fc.boolean(),
  flag: fc.boolean(),
  confuse: fc.option(fc.nat(20), { nil: null }),
  straySpace: fc.boolean(),
  comma: fc.boolean(),
  grouping: fc.boolean(),
});

const CONFUSE: Record<string, string> = { '0': 'O', '1': 'l', '8': 'B' };

/** Writes minor units as receipt text, with optional noise. */
function money(minor: number, exponent: number, noise: Noise | null): string {
  const digits = String(minor).padStart(exponent + 1, '0');
  let whole = digits.slice(0, digits.length - exponent);
  const fraction = digits.slice(digits.length - exponent);
  const mark = noise?.comma === true ? ',' : '.';
  if (noise?.grouping === true && whole.length > 3) {
    const sep = mark === ',' ? '.' : ',';
    const groups: string[] = [];
    while (whole.length > 3) {
      groups.unshift(whole.slice(-3));
      whole = whole.slice(0, -3);
    }
    whole = [whole, ...groups].join(sep);
  }
  let text = exponent === 0 ? whole : `${whole}${mark}${fraction}`;
  if (noise === null) return text;
  if (noise.confuse !== null) {
    // One digit as an OCR letter, never the first (a leading S or l is not tolerated as a digit).
    const chars = [...text];
    const at = 1 + (noise.confuse % Math.max(1, chars.length - 1));
    const ch = chars[at];
    const real = chars.filter((c) => c >= '0' && c <= '9').length;
    if (ch !== undefined && CONFUSE[ch] !== undefined && real >= 2) {
      chars[at] = CONFUSE[ch];
      text = chars.join('');
    }
  }
  if (noise.straySpace && exponent > 0) {
    const cut = text.lastIndexOf(mark);
    text = `${text.slice(0, cut)} ${text.slice(cut)}`;
  }
  if (noise.symbol) text = `$${text}`;
  if (noise.flag) text = `${text} A`;
  return text;
}

type Layout = 'inline' | 'quantity_inline' | 'quantity_below' | 'boxes';

function lineOf(item: Item): number {
  return item.unit * item.quantity;
}

/** Renders a receipt in a layout. Returns the input for the parser. */
function render(
  receipt: Receipt,
  layout: Layout,
  noises: readonly Noise[],
  order: readonly number[],
): string | { lines: OcrLine[] } {
  const e = currencyExponent(receipt.currency);
  const noiseAt = (i: number) => noises[i % Math.max(1, noises.length)] ?? null;
  const sum = receipt.items.reduce((n, i) => n + lineOf(i), 0);
  const total = sum + receipt.tax + receipt.tip;
  if (layout === 'boxes') {
    const lines: OcrLine[] = [];
    const add = (name: string, amount: number, row: number, jitter: number) => {
      const y = 100 + row * 40;
      lines.push({ text: name, confidence: 90, bbox: { x0: 20, y0: y, x1: 220, y1: y + 22 } });
      lines.push({
        text: money(amount, e, null),
        confidence: 90,
        bbox: { x0: 320, y0: y + jitter, x1: 400, y1: y + jitter + 22 },
      });
    };
    receipt.items.forEach((item, i) => add(item.name, lineOf(item), i, (i % 3) * 3 - 3));
    const n = receipt.items.length;
    if (receipt.tax > 0) add('Tax', receipt.tax, n, 2);
    if (receipt.tip > 0) add('Tip', receipt.tip, n + 1, -2);
    add('Total', total, n + 2, 1);
    // The OCR may give the lines in any order.
    const keyed = lines.map((line, i) => ({
      line,
      key: order[i % Math.max(1, order.length)] ?? 0,
    }));
    keyed.sort((a, b) => a.key - b.key);
    return { lines: keyed.map((k) => k.line) };
  }
  const out = ['THE TEST KITCHEN', '12 Example Road', ''];
  receipt.items.forEach((item, i) => {
    const amount = money(lineOf(item), e, noiseAt(i));
    if (layout === 'inline') out.push(`${item.name}    ${amount}`);
    else if (layout === 'quantity_inline') {
      out.push(`${item.quantity} x ${item.name}    ${amount}`);
    } else {
      out.push(item.name);
      out.push(`  ${item.quantity} @ ${money(item.unit, e, null)}    ${amount}`);
    }
  });
  out.push(`Subtotal    ${money(sum, e, null)}`);
  if (receipt.tax > 0) out.push(`Sales Tax    ${money(receipt.tax, e, noiseAt(97))}`);
  if (receipt.tip > 0) out.push(`Tip    ${money(receipt.tip, e, noiseAt(98))}`);
  out.push(`TOTAL    ${money(total, e, noiseAt(99))}`);
  out.push('Card    ' + money(total, e, null), 'Thank you!');
  return out.join('\n');
}

describe('text parser properties', () => {
  it('reads a rendered receipt back to the same items and total in every layout', () => {
    fc.assert(
      fc.property(
        receiptArb,
        fc.constantFrom<Layout>('inline', 'quantity_inline', 'quantity_below', 'boxes'),
        fc.array(noiseArb, { minLength: 1, maxLength: 5 }),
        fc.array(fc.nat(1000), { minLength: 1, maxLength: 40 }),
        (receipt, layout, noises, order) => {
          const input = render(receipt, layout, noises, order);
          const result = parseReceiptText(input, { currency: receipt.currency, locale: 'en' });
          const showsQuantity = layout === 'quantity_inline' || layout === 'quantity_below';
          expect(result.draft.items.map((i) => [i.name, i.quantity, i.line_minor])).toEqual(
            receipt.items.map((i) => [i.name, showsQuantity ? i.quantity : 1, lineOf(i)]),
          );
          const sum = receipt.items.reduce((n, i) => n + lineOf(i), 0);
          expect(result.draft.total_minor).toBe(sum + receipt.tax + receipt.tip);
          expect(result.draft.tax_minor).toBe(receipt.tax);
          expect(result.draft.tip_minor).toBe(receipt.tip);
          expect(receipt.tax === 0 || result.draft.tax_included === false).toBe(true);
          const codes = result.warnings.map((w) => w.code);
          expect(codes).not.toContain('total_mismatch');
          expect(codes).not.toContain('line_unparsed');
          // A quantity on its own line gives the unit price too.
          const unitsShown = layout === 'quantity_below';
          expect(result.draft.items.map((i) => (unitsShown ? i.unit_minor : null))).toEqual(
            receipt.items.map((i) => (unitsShown ? i.unit : null)),
          );
        },
      ),
      fcParams(),
    );
  });

  it('never throws and always gives a valid draft on arbitrary text', () => {
    fc.assert(
      fc.property(
        fc.array(fc.string({ unit: 'binary', maxLength: 80 }), { maxLength: 30 }),
        fc.constantFrom(...CURRENCIES),
        (lines, currency) => {
          const result = parseReceiptText(lines.join('\n'), { currency, locale: 'en' });
          expect(ScanDraft.safeParse(result.draft).success).toBe(true);
        },
      ),
      fcParams(),
    );
  });

  it('never throws on arbitrary receipt-like text', () => {
    const token = fc.constantFrom(
      'Total',
      'TOTAL',
      'Tax',
      'VAT',
      'Tip',
      'x',
      '@',
      '2',
      '12.50',
      '-1.00',
      '3.00-',
      '(2.00)',
      '$',
      'A',
      '%',
      '20%',
      'kg',
      '0.452',
      '/kg',
      'Cash',
      'Burger',
      'Suggested',
      'Net',
      'Gross',
      '1,234.50',
      'l2.5O',
      '',
    );
    const line = fc.array(token, { maxLength: 8 }).map((t) => t.join(' '));
    fc.assert(
      fc.property(fc.array(line, { maxLength: 40 }), fc.constantFrom(...CURRENCIES), (rows, c) => {
        const result = parseReceiptText(rows.join('\n'), { currency: c, locale: 'en' });
        expect(ScanDraft.safeParse(result.draft).success).toBe(true);
      }),
      fcParams(),
    );
  });

  it('never throws on arbitrary OCR pages', () => {
    const box = fc.record({
      x0: fc.double(),
      y0: fc.double(),
      x1: fc.double(),
      y1: fc.double(),
    });
    const ocrLine = fc.record(
      {
        text: fc.string({ maxLength: 40 }),
        confidence: fc.double(),
        bbox: fc.option(box, { nil: undefined }),
      },
      { requiredKeys: ['text'] },
    );
    fc.assert(
      fc.property(fc.array(ocrLine, { maxLength: 30 }), (lines) => {
        const result = parseReceiptText({ lines }, { currency: 'USD', locale: 'en' });
        expect(ScanDraft.safeParse(result.draft).success).toBe(true);
      }),
      fcParams(),
    );
  });
});

describe('text parser time', () => {
  const hostile = [
    '1.'.repeat(200),
    '1,'.repeat(200),
    'x2'.repeat(200),
    '2 x '.repeat(60),
    '('.repeat(250),
    '$'.repeat(250),
    'O'.repeat(120) + '.' + 'O'.repeat(120),
    'Total '.repeat(40),
    '- '.repeat(120),
    'a'.repeat(250),
    '% '.repeat(120),
  ].map((l) => l.slice(0, SCAN_TEXT_MAX_LINE_LENGTH));

  function timeFor(lines: number): number {
    const text = Array.from({ length: lines }, (_, i) => hostile[i % hostile.length]).join('\n');
    const start = performance.now();
    parseReceiptText(text, { currency: 'USD', locale: 'en' });
    return performance.now() - start;
  }

  it('stays linear in the number of hostile lines', () => {
    timeFor(100); // warm up
    const small = Math.max(timeFor(SCAN_TEXT_MAX_LINES / 4), 1);
    const large = timeFor(SCAN_TEXT_MAX_LINES);
    // 4 times the lines: well below 16 times the time (quadratic), with room for a busy machine.
    expect(large).toBeLessThan(small * 10 + 200);
    expect(large).toBeLessThan(3_000);
  });

  it('cuts a huge text at the caps quickly', () => {
    const huge = `${'Burger 1.00 '.repeat(500_000)}\n`.repeat(4);
    const start = performance.now();
    const result = parseReceiptText(huge, { currency: 'USD', locale: 'en' });
    expect(performance.now() - start).toBeLessThan(3_000);
    expect(result.warnings.map((w) => w.code)).toContain('input_truncated');
  });
});
