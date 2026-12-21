import { ScanDraft } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  digitalGrey,
  layoutScanDraft,
  looksDigital,
  mergeReceiptPages,
  ocrPageFromTextItems,
  pdfTextChars,
  readReceiptLayout,
  stackReceiptPages,
  blankStrips,
  boxStrips,
  textRotation,
  viewportMatrix,
  type OcrPage,
  type PdfTextItem,
  type ReceiptLayoutPage,
  EMPTY_TOTALS,
} from '../src/index';
import { parseReceiptText } from './parse-text';
import { pdfItemText } from '../src/text/pdf-text';
import { joinSplitDecimals } from '../src/text/amount';

/*
 * Digital receipts (04 Algorithms 3.13): a PDF's text layer as an OCR page, pages that follow one
 * another with no overlap, screenshots, and the parser rules D1 to D8 for layouts of shop apps.
 * Every shop name, address and number here is invented.
 */

const A4: [number, number, number, number] = [0, 0, 595, 842];
/** Advance of one character in font heights (a monospace font). */
const PITCH = 0.6;

/** A text item at `x`, baseline `y` (PDF user space, y up), font `size`, upright. */
function item(str: string, x: number, y: number, size = 10): PdfTextItem {
  return { str, transform: [size, 0, 0, size, x, y], width: str.length * size * PITCH, dir: 'ltr' };
}

/** The OCR page of items on an upright A4 page rendered at `scale`. */
function pageOf(items: readonly PdfTextItem[], scale = 2, rotation = 0) {
  const view = viewportMatrix(A4, scale, rotation);
  return ocrPageFromTextItems(items, {
    viewport: view.transform,
    width: view.width,
    height: view.height,
  });
}

const texts = (page: OcrPage) => page.lines.map((l) => l.text);

describe('ocrPageFromTextItems: lines from a text layer', () => {
  it('groups items by baseline, top to bottom, and gives boxes on the rendering', () => {
    const page = pageOf([item('Total 3.00', 40, 700), item('Apples 1.00', 40, 760)]);
    expect(texts(page)).toEqual(['Apples 1.00', 'Total 3.00']);
    expect(page.width).toBe(1190);
    expect(page.height).toBe(1684);
    const box = page.lines[0]?.bbox;
    // Baseline 760 in PDF space is (842 - 760) * 2 = 164 px from the top of the rendering.
    expect(box?.x0).toBeCloseTo(80);
    expect(box?.y0).toBeLessThan(164);
    expect(box?.y1).toBeGreaterThan(164);
    expect(page.lines.every((l) => l.confidence === 100)).toBe(true);
    expect(page.chars).toBe(19);
  });

  it('keeps items of one baseline in one line, left to right, whatever the file order', () => {
    // A price column drawn before the names, and a run listed right to left.
    const page = pageOf([
      item('2.50', 120, 700),
      item('Bread', 40, 700),
      item('1.25', 120, 680),
      item('Milk', 40, 680),
    ]);
    // The prices sit in their own column: cells of one row, which the row join puts together.
    expect(texts(page)).toEqual(['Bread', '2.50', 'Milk', '1.25']);
    const read = parseReceiptText(page, { currency: 'GBP', locale: 'en' });
    expect(itemsOf(read.draft)).toEqual([
      ['Bread', 1, null, 250],
      ['Milk', 1, null, 125],
    ]);
  });

  it('orders a right-to-left run by its place on the page, not its order in the file', () => {
    const rtl = (str: string, x: number): PdfTextItem => ({ ...item(str, x, 700), dir: 'rtl' });
    const page = pageOf([rtl('4.00', 70), rtl('Tea', 40)]);
    expect(texts(page)).toEqual(['Tea 4.00']);
  });

  it('splits a row at a wide gap into column cells, which the layout reader joins again', () => {
    const page = pageOf([
      item('Bananas', 40, 700),
      item('2', 300, 700),
      item('0.50', 380, 700),
      item('1.00', 500, 700),
    ]);
    expect(texts(page)).toEqual(['Bananas', '2', '0.50', '1.00']);
    const layout = readReceiptLayout(page, { currency: 'GBP', locale: 'en' });
    expect(layout.lines.map((l) => [l.name, l.quantity, l.unitMinor, l.lineMinor])).toEqual([
      ['Bananas', 2, 50, 100],
    ]);
  });

  it('joins a word drawn glyph by glyph, and keeps the spaces between words', () => {
    // "Total 12.00" as single glyphs with tight spacing and one wider word gap.
    const glyphs: PdfTextItem[] = [];
    let x = 40;
    for (const ch of 'Total') {
      glyphs.push(item(ch, x, 700));
      x += 6.2;
    }
    x += 4;
    for (const ch of '12.00') {
      glyphs.push(item(ch, x, 700));
      x += 6.2;
    }
    expect(texts(pageOf(glyphs))).toEqual(['Total 12.00']);
  });

  it('reads wide letter spacing as letters of one word', () => {
    const glyphs: PdfTextItem[] = [];
    let x = 40;
    for (const ch of 'RECEIPT') {
      glyphs.push(item(ch, x, 700));
      x += 9; // 3 points of tracking after each 6 point glyph
    }
    expect(texts(pageOf(glyphs))).toEqual(['RECEIPT']);
  });

  it('spells out ligatures and drops invisible characters', () => {
    expect(pdfItemText('ﬁsh oﬀer­')).toBe('fish offer');
    expect(texts(pageOf([item('Saﬀron ﬁllet 3.00', 40, 700)]))).toEqual(['Saffron fillet 3.00']);
    expect(pdfTextChars([item(' ​ ', 0, 0), item('ab c', 0, 0)])).toBe(3);
  });

  it('tells the turn of a sideways page and reads it after the turn', () => {
    // Text that runs up the page (a landscape receipt on a portrait page).
    const up = (str: string, x: number, y: number): PdfTextItem => ({
      str,
      transform: [0, 10, -10, 0, x, y],
      width: str.length * 10 * PITCH,
    });
    const items = [up('Milk 1.10', 300, 100), up('Total 1.10', 320, 100)];
    const upright = viewportMatrix(A4, 1, 0);
    const turn = textRotation(items, upright.transform);
    expect(turn).toBe(90);
    // Without the turn the lines are read, but have no place on the rendering.
    const plain = pageOf(items, 1, 0);
    expect(texts(plain)).toEqual(['Milk 1.10', 'Total 1.10']);
    expect(plain.width).toBeUndefined();
    const turned = pageOf(items, 1, turn);
    expect(texts(turned)).toEqual(['Milk 1.10', 'Total 1.10']);
    expect(turned.width).toBe(842);
    expect(textRotation(items, viewportMatrix(A4, 1, turn).transform)).toBe(0);
  });

  it('turns an upside down page by half a turn', () => {
    const down: PdfTextItem = {
      str: 'Total 2.00',
      transform: [-10, 0, 0, -10, 400, 500],
      width: 60,
    };
    expect(textRotation([down], viewportMatrix(A4, 1, 0).transform)).toBe(180);
  });

  it('leaves out a stamp at an angle', () => {
    const stamp: PdfTextItem = {
      str: 'PAID',
      transform: [7.07, 7.07, -7.07, 7.07, 200, 400],
      width: 24,
    };
    const page = pageOf([item('Tea 2.00', 40, 700), stamp]);
    expect(texts(page)).toEqual(['Tea 2.00']);
    expect(page.skipped).toBe(1);
  });
});

/** A coded page of lines with places, for the stack. */
function codedPage(rows: readonly [string, number, number][], aspect = 1.4): ReceiptLayoutPage {
  const lines = rows.map(([name, minor, y], i) => ({
    name,
    itemNumber: null,
    quantity: 1,
    unitMinor: null,
    lineMinor: minor,
    altLineMinor: null,
    taxCode: 'A',
    discountOf: null,
    confidence: 100,
    sourceLines: [i],
    page: 0,
    doubtful: false,
    place: { page: 0, box: { x0: 0.05, y0: y, x1: 0.95, y1: Math.min(1, y + 0.02) } },
  }));
  return {
    lines,
    hasEnd: false,
    aspect,
    totals: {
      ...EMPTY_TOTALS,
    },
  };
}

describe('stackReceiptPages: pages with no overlap', () => {
  it('keeps two equal lines on two pages: they are two printed lines', () => {
    const p1 = codedPage([
      ['Cola 330ml', 80, 0.3],
      ['Cola 330ml', 80, 0.5],
    ]);
    const p2 = {
      ...codedPage([
        ['Cola 330ml', 80, 0.1],
        ['Crisps', 120, 0.3],
      ]),
      totals: { ...p1.totals, totalMinor: 360 },
      hasEnd: true,
    };
    const merged = stackReceiptPages([p1, p2], { currency: 'GBP' });
    expect(merged.lines.map((l) => [l.name, l.page])).toEqual([
      ['Cola 330ml', 0],
      ['Cola 330ml', 0],
      ['Cola 330ml', 1],
      ['Crisps', 1],
    ]);
    expect(merged.placements).toEqual([
      { page: 0, top: 0 },
      { page: 1, top: 1.4 },
    ]);
    expect(merged.checks.find((c) => c.name === 'total')?.ok).toBe(true);
    // The photo merge would have taken the copies at the seam as one line.
    expect(layoutScanDraft(merged, { currency: 'GBP' }).draft.items).toHaveLength(4);
  });

  it('keeps one copy of a row cut by the page break and read on both pages', () => {
    const p1 = codedPage([
      ['Bread', 150, 0.5],
      ['Butter', 210, 0.975],
    ]);
    const p2 = codedPage([
      ['Butter', 210, 0.01],
      ['Jam', 300, 0.3],
    ]);
    const merged = stackReceiptPages([p1, p2], { currency: 'GBP' });
    expect(merged.lines.map((l) => l.name)).toEqual(['Bread', 'Butter', 'Jam']);
    expect(merged.warnings.map((w) => w.code)).toContain('seam_line_split');
  });

  it('never repairs pages read from their own text: two equal rows there are two rows', () => {
    const p1 = codedPage([
      ['Bread', 150, 0.5],
      ['Butter', 210, 0.975],
    ]);
    const p2 = codedPage([
      ['Butter', 210, 0.01],
      ['Jam', 300, 0.3],
    ]);
    const merged = stackReceiptPages([p1, p2], { currency: 'GBP', exact: [true, true] });
    expect(merged.lines.map((l) => l.name)).toEqual(['Bread', 'Butter', 'Butter', 'Jam']);
    expect(merged.warnings.map((w) => w.code)).not.toContain('seam_line_split');
  });

  it('links a coupon at the top of a page to the item at the end of the page before', () => {
    const p1 = codedPage([['Cheese', 400, 0.5]]);
    const p2 = codedPage([['', -100, 0.3]]);
    const merged = stackReceiptPages([p1, p2], { currency: 'GBP' });
    expect(merged.lines[1]?.discountOf).toBe(0);
  });

  it('takes each total from the last page that printed it', () => {
    const p1 = { ...codedPage([['Tea', 200, 0.5]]) };
    const p2 = {
      ...codedPage([['Cake', 300, 0.2]]),
      totals: { ...p1.totals, totalMinor: 500, paymentMinor: 500 },
    };
    const merged = stackReceiptPages([p1, p2], { currency: 'GBP' });
    expect(merged.totals.totalMinor).toBe(500);
    expect(merged.order).toEqual([0, 1]);
  });
});

describe('screenshots and tall pictures', () => {
  /** A white picture with dark text bars, as a screenshot. */
  function screenshot(width: number, height: number, noise = 0): Uint8ClampedArray {
    const px = new Uint8ClampedArray(width * height * 4);
    let seed = 7;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        const ink = y % 20 < 6 && x % 9 < 5 && x > 10 && x < width - 10;
        seed = (seed * 1103515245 + 12345) % 2147483648;
        const jitter = noise === 0 ? 0 : (seed % (noise + 1)) - Math.floor(noise / 2);
        const v = ink ? 30 : Math.min(255, 255 - Math.abs(jitter));
        px[i] = v;
        px[i + 1] = v;
        px[i + 2] = v;
        px[i + 3] = 255;
      }
    }
    return px;
  }

  it('tells a screenshot from a photo of paper by its exact white', () => {
    expect(looksDigital(screenshot(200, 400), 200, 400)).toBe(true);
    // Sensor noise of a few levels on the paper: a photo.
    expect(looksDigital(screenshot(200, 400, 6), 200, 400)).toBe(false);
    // Too small to judge.
    expect(looksDigital(screenshot(20, 20), 20, 20)).toBe(false);
    // A dark mode screen fails safe to the photo path.
    const dark = new Uint8ClampedArray(200 * 400 * 4).fill(20);
    expect(looksDigital(dark, 200, 400)).toBe(false);
  });

  it('puts transparent pixels on white and scales small print up', () => {
    const rgba = new Uint8ClampedArray([0, 0, 0, 0, 0, 0, 0, 255]);
    const grey = digitalGrey(rgba, 2, 1, null);
    expect([...grey.data]).toEqual([255, 0]);
    expect(digitalGrey(rgba, 2, 1, 4).width).toBe(4);
  });

  it('cuts a tall screenshot in blank rows only, with no overlap', () => {
    // 100 wide, 400 tall: a dark text row of 6 pixels every 20 rows on a white screen.
    const width = 100;
    const height = 400;
    const data = new Uint8Array(width * height).fill(255);
    const text = (y: number) => y % 20 >= 7 && y % 20 < 13;
    for (let y = 0; y < height; y += 1) {
      if (!text(y)) continue;
      for (let x = 10; x < 90; x += 2) data[y * width + x] = 0;
    }
    const strips = blankStrips({ width, height, data }, 150);
    expect(strips[0]?.y0).toBe(0);
    expect(strips[strips.length - 1]?.y1).toBe(height);
    for (let k = 0; k < strips.length; k += 1) {
      const s = strips[k] as { y0: number; y1: number };
      expect(s.y1 - s.y0).toBeLessThanOrEqual(150);
      expect(text(s.y1 - 1) && s.y1 < height && text(s.y1)).toBe(false);
    }
    // Each strip starts where the one before it ends.
    for (let k = 1; k < strips.length; k += 1) expect(strips[k]?.y0).toBe(strips[k - 1]?.y1);
    // A picture with no blank row (a checkerboard) is cut at the most height.
    const solid = {
      width: 10,
      height: 50,
      data: Uint8Array.from({ length: 500 }, (_, i) => ((i % 10) + Math.floor(i / 10)) % 2),
    };
    expect(blankStrips({ ...solid, data: solid.data.map((v) => (v === 0 ? 0 : 200)) }, 20)).toEqual(
      [
        { y0: 0, y1: 20 },
        { y0: 20, y1: 40 },
        { y0: 40, y1: 50 },
      ],
    );
  });

  it('cuts in blank rows when a frame line runs down both sides of the picture', () => {
    // 100 wide, 400 tall, a 2 pixel dark frame at each side, text rows of 6 pixels every 20 rows.
    const width = 100;
    const height = 400;
    const data = new Uint8Array(width * height).fill(255);
    const text = (y: number) => y % 20 >= 7 && y % 20 < 13;
    for (let y = 0; y < height; y += 1) {
      for (const x of [0, 1, 98, 99]) data[y * width + x] = 20;
      if (!text(y)) continue;
      for (let x = 10; x < 90; x += 2) data[y * width + x] = 0;
    }
    const strips = blankStrips({ width, height, data }, 150);
    expect(strips.length).toBeGreaterThan(2);
    for (const s of strips.slice(0, -1)) {
      expect(s.y1 - s.y0).toBeLessThan(150);
      expect(text(s.y1 - 1) || text(s.y1)).toBe(false);
    }
  });

  it('cuts a rendered text page between its line boxes', () => {
    const boxes = [10, 40, 70, 100, 130, 160, 190].map((y) => ({ y0: y, y1: y + 14 }));
    const strips = boxStrips(220, boxes, 90);
    for (const s of strips) {
      for (const b of boxes)
        expect(b.y1 <= s.y0 || b.y0 >= s.y1 || (b.y0 >= s.y0 && b.y1 <= s.y1)).toBe(true);
    }
    expect(strips.map((s) => s.y1 - s.y0).every((h) => h <= 90)).toBe(true);
    expect(boxStrips(80, boxes.slice(0, 2), 90)).toEqual([{ y0: 0, y1: 80 }]);
  });
});

function plain(lines: readonly string[], currency = 'GBP') {
  const r = parseReceiptText(lines.join('\n'), { currency, locale: 'en' });
  expect(ScanDraft.safeParse(r.draft).success).toBe(true);
  return r;
}

const itemsOf = (draft: ScanDraft) =>
  draft.items.map((i) => [i.name, i.quantity, i.unit_minor, i.line_minor]);

describe('digital receipt layouts in the text parser (D1 to D5)', () => {
  it('a delivery order: total at the top, quantity first rows, fees, negative promotions', () => {
    const r = plain([
      '12 May 2026',
      "Thanks for ordering, Sam. Here's your receipt for Lotus Noodle Bar.",
      'Total £14.08',
      '£6.10',
      'Member savings and other promotions applied',
      '1   Pad Thai   £9.80',
      '2   Spring Rolls   £3.20',
      '1   Jasmine Rice   £2.90',
      'Item subtotal   £15.90',
      'Delivery Fee   £2.49',
      'Marketplace Fee   £1.79',
      'Delivery discount   -£2.49',
      'Promotion   -£3.61',
      'Payments',
      'Visa ••••0000   £14.08',
      '12/05/2026 19:02',
      '3.2 miles, 18 minutes',
    ]);
    expect(itemsOf(r.draft)).toEqual([
      ['Pad Thai', 1, null, 980],
      ['Spring Rolls', 2, null, 320],
      ['Jasmine Rice', 1, null, 290],
    ]);
    expect(r.draft.service_minor).toBe(428);
    expect(r.draft.discount_minor).toBe(610);
    expect(r.draft.total_minor).toBe(1408);
    expect(r.warnings.map((w) => w.code)).toEqual([]);
  });

  it('a ride receipt: fare parts as lines, credits and distances left out', () => {
    const r = plain([
      '3 Jun 2026',
      'Thanks for riding, Sam',
      'Total £12.35',
      '£0.60',
      'Credits earned',
      'Trip fare   £11.10',
      'Wait Time   £1.25',
      'Payments',
      'Mastercard ••••0000   £12.35',
      'Trip details',
      'Standard',
      '4.21 miles, 14 minutes',
    ]);
    expect(itemsOf(r.draft)).toEqual([
      ['Trip fare', 1, null, 1110],
      ['Wait Time', 1, null, 125],
    ]);
    expect(r.draft.total_minor).toBe(1235);
    expect(r.warnings.map((w) => w.code)).not.toContain('total_mismatch');
  });

  it('D4: table columns with quantity, unit price and a VAT rate column', () => {
    const r = plain([
      'Description   Qty   Unit price   VAT   Amount',
      'Oat drink 1L   2   £1.40   0%   £2.80',
      'Kitchen roll   1   £3.25   20%   £3.25',
      'Bin bags   3   £1.10   £3.30   20%',
      'Subtotal   £9.35',
      'VAT   £1.09',
      'Total   £9.35',
    ]);
    expect(itemsOf(r.draft)).toEqual([
      ['Oat drink 1L', 2, 140, 280],
      ['Kitchen roll', 1, 325, 325],
      ['Bin bags', 3, 110, 330],
    ]);
    expect(r.draft.tax_included).toBe(true);
  });

  it('D4: a count with no product (a size column) is left in the name', () => {
    const r = plain(['Cola 2 1.50 1.50', 'Total 1.50']);
    expect(itemsOf(r.draft)).toEqual([['Cola 2 1.50', 1, null, 150]]);
  });
});

/** The coded layout reader on lines of text, then the draft. */
function coded(lines: readonly string[]) {
  const page = readReceiptLayout(lines.join('\n'), { currency: 'GBP', locale: 'en' });
  const merged = mergeReceiptPages([page], { currency: 'GBP' });
  return { page, built: layoutScanDraft(merged, { currency: 'GBP' }) };
}

/** The shape of a supermarket app's digital receipt, with invented content. */
const APP_RECEIPT = [
  'Copy',
  'Southtown',
  'VAT NO. GB000000000',
  'Enter survey: shop.example/say',
  '& you can win £100 of vouchers.',
  '£',
  'Stoneground Loaf 2 x £2.49   4.98 A',
  '     DISCOUNT 50%   -2.50',
  'Pork Pie   1.79 A',
  '     DISCOUNT 50%   -0.90',
  'Berry Mix   1.29 B',
  'Apple Juice   1.29 B',
  'Salted Peanuts   0.89 B',
  'Smoked Ham   6.50 A',
  '  0.412 kg @ £15.78/kg',
  'Red Grapes 0071234   1.69 A',
  '    Price Cut   -0.20',
  '10 Toast Waffles   1.45 A',
  '---------------------------',
  'TOTAL   16.28',
  'CARD   16.28',
  '---------------------------',
  '*CUSTOMER COPY* - PLEASE RETAIN RECEIPT',
  'Date: 01/02/26   Time: 10:11:12',
  'MID: ********00000   TID: ****0000',
  'DEBIT MASTERCARD   ************0000',
  'Contactless   SALE',
  'Amount £16.28',
  'APPROVED   AUTH CODE 000000',
  '---------------------------',
  'TOTAL DISCOUNT   3.60',
  'VAT RATE   SALES £   VAT £',
  'A   0 %   12.81   0.00',
  'B   20 %   3.47   0.58',
  '0001   000000/00   01.02.26   10:11',
  'Points collected',
  '12 Example Street, Southtown',
];

describe('digital receipt layouts in the coded reader (D4, D6 to D11)', () => {
  it('reads a supermarket app receipt: multibuy, discounts on their items, weight row, VAT table', () => {
    const { built } = coded(APP_RECEIPT);
    const { draft } = built;
    expect(
      draft.items.map((i) => [i.name, i.line_minor - (i.coupon_minor ?? 0), i.tax_code]),
    ).toEqual([
      ['Stoneground Loaf', 248, 'A'],
      ['Pork Pie', 89, 'A'],
      ['Berry Mix', 129, 'B'],
      ['Apple Juice', 129, 'B'],
      ['Salted Peanuts', 89, 'B'],
      ['Smoked Ham', 650, 'A'],
      ['Red Grapes', 149, 'A'],
      ['10 Toast Waffles', 145, 'A'],
    ]);
    expect(draft.items[0]?.quantity).toBe(2);
    expect(draft.items[0]?.unit_minor).toBe(249);
    expect(draft.total_minor).toBe(1628);
    expect(draft.tax_included).toBe(true);
    expect(draft.tax_minor).toBe(58);
    expect(draft.tax_groups).toEqual([
      { code: 'A', rate: '0', net_minor: 1281, tax_minor: 0 },
      { code: 'B', rate: '20', net_minor: 289, tax_minor: 58 },
    ]);
    // D6: "TOTAL DISCOUNT" is the printed savings, checked against the discounts.
    expect(draft.savings_minor).toBe(360);
    expect(built.warnings).toEqual([]);
  });

  it('D7: a weight row under its item is no line', () => {
    const { page } = coded(['Smoked Ham   6.50 A', '  0.412 kg @ £15.78/kg', 'TOTAL 6.50']);
    expect(page.lines.map((l) => l.lineMinor)).toEqual([650]);
  });

  it('D6: a rate printed with a space before its sign is read in the tax table', () => {
    const { page } = coded([
      'Tea 1.00 A',
      'Cake 2.40 B',
      'TOTAL 3.40',
      'VAT RATE SALES VAT',
      'A 0 % 1.00 0.00',
      'B 20 % 2.40 0.40',
    ]);
    expect(page.totals.taxGroups.map((g) => [g.code, g.rateBasisPoints, g.taxMinor])).toEqual([
      ['A', 0, 0],
      ['B', 2000, 40],
    ]);
  });

  it('D4: a table row with a bare count and a VAT rate column', () => {
    const { page } = coded([
      'Oat drink 1L   2   £1.40   0%   £2.80',
      'Bin bags   3   £1.10   20%   £3.30',
      'Subtotal   £6.10',
      'VAT   £0.55',
      'Total   £6.10',
    ]);
    expect(page.lines.map((l) => [l.name, l.quantity, l.unitMinor, l.lineMinor])).toEqual([
      ['Oat drink 1L', 2, 140, 280],
      ['Bin bags', 3, 110, 330],
    ]);
    // A subtotal equal to the total on a receipt with tax holds the tax: no total before tax.
    expect(page.totals.totalExclMinor).toBeNull();
  });

  it('D12: an invoice row keeps its count, price before VAT and VAT out of the name', () => {
    const { page, built } = coded([
      'Description   Quantity   Price (ex VAT)   VAT   Price',
      'Home Broadband   1   £20.83   £4.17   £25.00',
      'Router hire   2   £2.50   £0.50   £6.00',
      'Total   £31.00',
    ]);
    expect(page.lines.map((l) => [l.name, l.quantity, l.unitMinor, l.lineMinor])).toEqual([
      ['Home Broadband', 1, null, 2500],
      ['Router hire', 2, null, 600],
    ]);
    expect(built.draft.items.map((i) => i.name)).toEqual(['Home Broadband', 'Router hire']);
  });

  it('D12: a column that gives the line with the count is the unit price', () => {
    const { page } = coded(['Desk lamp   2   £12.00   £0.00   £24.00', 'Total   £24.00']);
    expect(page.lines.map((l) => [l.name, l.quantity, l.unitMinor, l.lineMinor])).toEqual([
      ['Desk lamp', 2, 1200, 2400],
    ]);
  });

  it('D4: a size such as 4x40 in a name is no quantity when the columns say otherwise', () => {
    const { page } = coded([
      'Wood screws 4x40   2   £4.10   20%   £8.20',
      'Wall plugs   1   £1.80   20%   £1.80',
      'Subtotal   £10.00',
      'VAT   £1.67',
      'Total   £10.00',
    ]);
    expect(page.lines.map((l) => [l.name, l.quantity, l.unitMinor, l.lineMinor])).toEqual([
      // The name cleaner spaces the multiplication sign out, as on till paper.
      ['Wood screws 4 x 40', 2, 410, 820],
      ['Wall plugs', 1, 180, 180],
    ]);
  });

  it('D10: joins a last digit split off the only amount of a row, and nothing else', () => {
    expect(joinSplitDecimals(['1.5', '8', 'A'], 2)).toEqual(['1.58', 'A']);
    expect(joinSplitDecimals(['Bananas', '0.4', '7'], 2)).toEqual(['Bananas', '0.47']);
    // Another amount in the row: the gap may part two columns. It is joined only when the
    // joined amount equals another amount of the row, or is zero at the end of the row.
    expect(joinSplitDecimals(['1', 'x', '3.49', '3.4', '9', 'Z'], 2)).toEqual([
      '1',
      'x',
      '3.49',
      '3.49',
      'Z',
    ]);
    expect(joinSplitDecimals(['1x', '6.0', '0', '-6.00', 'Z'], 2)).toEqual([
      '1x',
      '6.00',
      '-6.00',
      'Z',
    ]);
    expect(joinSplitDecimals(['1x', '6.00', '-6.0', '0', 'Z'], 2)).toEqual([
      '1x',
      '6.00',
      '-6.00',
      'Z',
    ]);
    expect(joinSplitDecimals(['B', 'VAT', '0%', '31.20', '0.0', '0'], 2)).toEqual([
      'B',
      'VAT',
      '0%',
      '31.20',
      '0.00',
    ]);
    expect(joinSplitDecimals(['2.40', '1.5', '8'], 2)).toEqual(['2.40', '1.5', '8']);
    // Not at the end, three decimals, or a currency with no cents.
    expect(joinSplitDecimals(['1.5', '8', 'kg', 'pack'], 2)).toEqual(['1.5', '8', 'kg', 'pack']);
    expect(joinSplitDecimals(['0.79', '0'], 2)).toEqual(['0.79', '0']);
    expect(joinSplitDecimals(['1.5', '8'], 0)).toEqual(['1.5', '8']);
    const page = readReceiptLayout(
      ['Granola 1.99 A', 'Bananas', '1.5 8 A', 'TOTAL 3.57'].join('\n'),
      {
        currency: 'GBP',
        locale: 'en',
      },
    );
    expect(page.lines.map((l) => l.lineMinor)).toEqual([199, 158]);
    // A rebate row whose line amount is split keeps its sign.
    const rebate = readReceiptLayout(
      [
        'Oat Flakes',
        '410221 1x 7.20 7.20 Z',
        'Coupon',
        'Rebate Oat Flakes',
        '810004 1x 3.00 -3.0 0 Z',
        'TOTAL 4.20',
      ].join('\n'),
      { currency: 'GBP', locale: 'en' },
    );
    expect(rebate.lines.map((l) => l.lineMinor)).toEqual([720, -300]);
  });

  it('a warehouse app receipt: note rows, coupon pairs, a repeated item, split numbers, VAT on top', () => {
    // The layout of a warehouse club app receipt, with invented items: a name row, then
    // `<item number> 1x <unit> <line> <code>`. Note rows sit between items and coupons. A coupon
    // or rebate is its own pair with a negative line. The reader set a gap inside some numbers.
    const { page, built } = coded([
      'Oat Flakes',
      '410221 1x 7.20 7.20 Z',
      'Coupon',
      'Oat Brand',
      '820010 1x 1.50 -1.5 0 Z',
      'Lamp Oil',
      '410555 1x 12.00 12.00 A',
      'Item bottom of basket',
      'Lamp Oil Promo',
      '820011 1x 2.00 -2.00 A',
      'Item bottom of basket',
      'Lamp Oil',
      '410555 1x 12.0 0 12.00 A',
      'Coupon',
      'Lamp Oil Promo',
      '820011 1x 2.00 -2.00 A',
      'Green Tea',
      '410777 1x 5.40 5.40 Z',
      'Coupon',
      'IRC Green Tea',
      '830001 1x 3.00 -3.0 0 Z',
      '**** TOTAL (INCL VAT) 3 2.10',
      '**** TOTAL (EXCL VAT) 28.10',
      'VAT Amount 4.00',
      'Card Paid: 3 2.10',
      'VAT Code Excl VAT VAT',
      'A VAT 20% 20.00 4.00',
      'z VAT O% 8.10 0.0 0',
      'TOTAL NUMBER OF ITEMS SOLD = 4',
    ]);
    expect(page.lines.map((l) => [l.lineMinor, l.taxCode, l.discountOf])).toEqual([
      [720, 'Z', null],
      [-150, 'Z', 0],
      [1200, 'A', null],
      [-200, 'A', 2],
      [1200, 'A', null],
      [-200, 'A', 4],
      [540, 'Z', null],
      [-300, 'Z', 6],
    ]);
    // `3 2.10` is 32.10: the total before VAT plus the VAT, and the gross of the groups.
    expect(page.totals.totalMinor).toBe(3210);
    expect(page.totals.paymentMinor).toBe(3210);
    // `O%` is a rate of 0, and `0.0 0` its VAT.
    expect(
      page.totals.taxGroups.map((g) => [g.code, g.rateBasisPoints, g.netMinor, g.taxMinor]),
    ).toEqual([
      ['A', 2000, 2000, 400],
      ['Z', 0, 810, 0],
    ]);
    const { draft } = built;
    expect(draft.items.map((i) => [i.name, i.line_minor, i.coupon_minor ?? 0, i.tax_code])).toEqual(
      [
        ['Oat Flakes', 720, 150, 'Z'],
        ['Lamp Oil', 1200, 200, 'A'],
        ['Lamp Oil', 1200, 200, 'A'],
        ['Green Tea', 540, 300, 'Z'],
      ],
    );
    expect(draft.total_minor).toBe(3210);
    expect(draft.tax_minor).toBe(400);
    // The lines after coupons are the nets: the VAT goes on top.
    expect(draft.tax_included).toBe(false);
    expect(built.warnings).toEqual([]);
  });

  it('keeps a total with a short number before it when nothing confirms the join', () => {
    const page = readReceiptLayout(['Lamp Oil 12.00 A', 'TOTAL 2 1.60'].join('\n'), {
      currency: 'GBP',
      locale: 'en',
    });
    expect(page.totals.totalMinor).toBe(160);
  });

  it('D9: keeps a short number that ends a name, and drops a long product code', () => {
    const page = readReceiptLayout(
      ['Tomatoes 400 0.89 A', 'Batteries AA 4 3.20 B', 'Grapes 0071234 1.49 A', 'TOTAL 5.58'].join(
        '\n',
      ),
      { currency: 'GBP', locale: 'en' },
    );
    expect(page.lines.map((l) => [l.name, l.itemNumber, l.lineMinor])).toEqual([
      ['Tomatoes 400', null, 89],
      ['Batteries AA 4', null, 320],
      ['Grapes', '0071234', 149],
    ]);
  });
});

/** An item ending at `right` (a right aligned amount column). */
function rightItem(str: string, right: number, y: number, size = 10): PdfTextItem {
  return item(str, right - str.length * size * PITCH, y, size);
}

/**
 * The text layer of a broadband and phone bill in the shape suppliers send (B1 to B3), invented:
 * section headings over `Detail  Amount` tables, a price struck through before the price paid,
 * discount rows with offer end dates under it, then the total and the account balance.
 */
function broadbandBill(opts: { offerIndent: number; credit: boolean }): PdfTextItem[] {
  const note = (y: number) =>
    item('• Offer end date: 29th August 2027', 60 + opts.offerIndent, y, 8);
  return [
    item('Account: 000000000', 400, 800, 7),
    item('MR A SAMPLE', 400, 790, 7),
    item('Previous Broadband & Talk bill', 150, 740, 16),
    item('26 October - 25 November', 200, 700, 10),
    item('Broadband', 60, 520, 13),
    item('Detail', 60, 500),
    rightItem('Amount', 540, 500),
    item('Home WiFi', 60, 480),
    rightItem('£0.00', 540, 480),
    item('Full Fibre Superfast', 60, 460),
    item('£49.00', 440, 460),
    rightItem('£25.00', 540, 460),
    item('In-Contract discount: -£3.00', 60, 440),
    note(426),
    item('Broadband Subscription Discounted: -£21.00', 60, 410),
    note(396),
    item('Talk', 60, 370, 13),
    item('Detail', 60, 350),
    rightItem('Amount', 540, 350),
    item('Internet Calls', 60, 330),
    rightItem('£0.00', 540, 330),
    item('Pay As You Talk', 60, 310),
    rightItem('£0.00', 540, 310),
    item('Total bill statement', 60, 280),
    rightItem('£25.00', 540, 280),
    item('Balance brought forward', 60, 260),
    rightItem(opts.credit ? '-£49.88' : '£49.88', 540, 260),
    item('Balance', 60, 236, 13),
    item(opts.credit ? 'Credit' : 'To pay', 440, 236),
    rightItem(opts.credit ? '£24.88' : '£74.88', 540, 236, 14),
    item('Credit goes towards paying your next bill(s)', 60, 222, 8),
    item('Bill generated on 12th October 2025', 380, 180, 8),
  ];
}

/** A bill's text layer read as the app reads a PDF page: lines, the reading, the draft. */
function readBillPdf(items: readonly PdfTextItem[]) {
  const page = readReceiptLayout(pageOf(items), { currency: 'GBP', locale: 'en' });
  const merged = mergeReceiptPages([page], { currency: 'GBP' });
  return { page, merged, built: layoutScanDraft(merged, { currency: 'GBP' }) };
}

const billItems = (draft: ScanDraft) =>
  draft.items.map((i) => [i.name, i.line_minor, i.coupon_minor ?? 0]);

describe('bills read from a PDF (B1 to B3)', () => {
  it('reads each charge under its table heading, with its discounts, and nothing else', () => {
    for (const offerIndent of [0, 12]) {
      const { page, merged, built } = readBillPdf(broadbandBill({ offerIndent, credit: true }));
      expect(billItems(built.draft)).toEqual([
        ['Home WiFi', 0, 0],
        ['Full Fibre Superfast', 4900, 2400],
        ['Internet Calls', 0, 0],
        ['Pay As You Talk', 0, 0],
      ]);
      // Offer end dates and headings are no lines the reader was unsure of.
      expect(page.unread).toEqual([]);
      // Both printed prices of the fibre line are explained by its discounts: no repair.
      expect(merged.warnings ?? []).toEqual([]);
    }
  });

  it('a bill paid from credit on the account costs nothing, and the credit left is no payment', () => {
    const { page, built } = readBillPdf(broadbandBill({ offerIndent: 12, credit: true }));
    expect(page.totals.paymentMinor).toBeNull();
    expect(built.draft.total_minor).toBe(0);
    expect(built.draft.discount_minor).toBe(2500);
    expect(built.warnings).toEqual([]);
  });

  it('a debt brought forward is not taken off the bill', () => {
    const { built } = readBillPdf(broadbandBill({ offerIndent: 12, credit: false }));
    expect(built.draft.total_minor).toBe(2500);
    expect(built.draft.discount_minor).toBe(0);
    expect(built.warnings).toEqual([]);
  });

  it('credit that covers part of a bill leaves the rest to pay, whatever sign it is printed with', () => {
    for (const opening of ['£10.00 CR', '-£10.00']) {
      const { built } = coded([
        'Line rental   £25.00',
        'Total charges   £25.00',
        `Previous balance   ${opening}`,
        'New balance   £15.00',
      ]);
      expect(built.draft.total_minor).toBe(1500);
      expect(built.draft.discount_minor).toBe(1000);
      expect(built.warnings).toEqual([]);
    }
  });
});
