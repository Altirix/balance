import { describe, expect, it } from 'vitest';
import {
  layoutScanDraft,
  mergeReceiptPages,
  readReceiptLayout,
  type LayoutLine,
  type LayoutTotals,
  type OcrPage,
  EMPTY_TOTALS,
} from '../src/index';
import { parseReceiptText } from './parse-text';
import { checkReceiptLayout } from '../src/text/checks';
import { readPriceWord } from '../src/text/layout-row';
import { seamSimilarity } from '../src/text/merge';
import { receiptText, syntheticPages, TRUTH } from './fixtures/uk-warehouse-pages';

const GBP = { currency: 'GBP', locale: 'en' } as const;

/** The parts of a line that the truth file has. */
function shape(line: LayoutLine) {
  return {
    name: line.name,
    itemNumber: line.itemNumber,
    quantity: line.quantity,
    unitMinor: line.unitMinor,
    lineMinor: line.lineMinor,
    taxCode: line.taxCode,
    discountOf: line.discountOf,
  };
}

const TRUTH_LINES = TRUTH.lines.map((l) => ({
  name: l.name,
  itemNumber: l.itemNumber,
  quantity: l.quantity,
  unitMinor: l.unitMinor,
  lineMinor: l.lineMinor,
  taxCode: l.taxCode,
  discountOf: l.discountOf ?? null,
}));

/** Identifiers of the made-up card slip that must never come out. */
const SECRETS = [
  '99999999999999',
  '1234',
  'A0000000099999',
  '123456',
  '00000000000',
  '111111111111',
];

function readPages(pages: readonly OcrPage[]) {
  return pages.map((p, i) => readReceiptLayout(p, GBP, i));
}

describe('readPriceWord', () => {
  it.each([
    ['8.99', { minor: 899, negative: false, code: null }],
    ['8.99Z', { minor: 899, negative: false, code: 'Z' }],
    ['4.50-Z', { minor: 450, negative: true, code: 'Z' }],
    ['4.50-', { minor: 450, negative: true, code: null }],
    ['4.50-7', { minor: 450, negative: true, code: 'Z' }],
    ['5.99.7', { minor: 599, negative: false, code: 'Z' }],
    ['£454.75', { minor: 45475, negative: false, code: null }],
  ])('%s', (word, expected) => {
    expect(readPriceWord(word, 2, ['.', ','])).toEqual(expected);
  });

  it.each(['329540', '1x', '1.5KG', '2X736ML', '7/233', 'DATE'])('%s is no price', (word) => {
    expect(readPriceWord(word, 2, ['.', ','])).toBeNull();
  });
});

describe('readReceiptLayout on the clean receipt text', () => {
  const page = readReceiptLayout(receiptText(), GBP);

  it('reads every line exactly: name, item number, quantity, prices, sign, code, coupon link', () => {
    expect(page.lines.map(shape)).toEqual(TRUTH_LINES);
    expect(page.hasEnd).toBe(true);
  });

  it('reads the totals block and the tax table, and never the tax amount as an item', () => {
    expect(page.totals).toEqual({
      totalMinor: 45475,
      totalExclMinor: 42201,
      taxMinor: 3274,
      paymentMinor: 45475,
      itemsSold: 45,
      savingsMinor: 5000,
      couponCount: 11,
      tipMinor: null,
      serviceMinor: null,
      discountMinor: null,
      openingBalanceMinor: null,
      closingBalanceMinor: null,
      taxIncludedStated: null,
      taxGroups: [
        { code: 'A', rateBasisPoints: 2000, netMinor: 16374, taxMinor: 3274, grossMinor: 19648 },
        { code: 'Z', rateBasisPoints: 0, netMinor: 25827, taxMinor: 0, grossMinor: 25827 },
      ],
    });
    expect(page.lines.some((l) => l.lineMinor === 3274)).toBe(false);
  });

  it('keeps no card, merchant, terminal, or membership number in any field', () => {
    const text = JSON.stringify(page);
    for (const secret of SECRETS) expect(text).not.toContain(secret);
  });

  it('balances: the line prices are before tax, and every check passes', () => {
    const result = checkReceiptLayout(page.lines, page.totals, GBP);
    expect(result.pricesIncludeTax).toBe(false);
    expect(result.checks.every((c) => c.ok)).toBe(true);
    expect(result.checks.map((c) => c.name)).toEqual([
      'items_sold',
      'total',
      'tax_group',
      'tax_group',
      'totals',
      'payment',
      'coupon_count',
      'savings',
    ]);
    expect(result.warnings).toEqual([]);
  });
});

describe('readReceiptLayout rows', () => {
  it('reads the one row form with a code after the amount', () => {
    const page = readReceiptLayout(
      ['Milk 2L 1.10 Z', 'Batteries 4.00 A', 'Coupon 1.00-A', 'TOTAL 4.10'].join('\n'),
      GBP,
    );
    expect(page.lines.map((l) => [l.name, l.lineMinor, l.taxCode, l.discountOf])).toEqual([
      ['Milk 2L', 110, 'Z', null],
      ['Batteries', 400, 'A', null],
      ['Coupon', -100, 'A', 1],
    ]);
    expect(page.totals.totalMinor).toBe(410);
  });

  it('takes only the one name row above a coded row, not the shop name over it', () => {
    const page = readReceiptLayout(
      ['WAREHOUSE CLUB', 'ARTICHOKES', '100201   1x   2.50   2.50 Z', 'TOTAL 2.50'].join('\n'),
      GBP,
    );
    expect(page.lines.map((l) => l.name)).toEqual(['ARTICHOKES']);
  });

  it('takes a second reading when the quantity times the unit price is not the line amount', () => {
    const page = readReceiptLayout('CHICKEN THIGHS\n1243 1x 6.48 6.43 Z', GBP);
    expect(page.lines[0]).toMatchObject({ lineMinor: 643, altLineMinor: 648, unitMinor: 648 });
  });

  it('reads Z as 7 or 2, Ix as 1x, and skips junk words around the row', () => {
    const page = readReceiptLayout(
      [
        'PITD MEDJOOL DATE',
        'Ee 539496 Ix 8.99 8.99 7 EEE',
        'IRC ORGANIC',
        '699135 / 1x 4.50 4.50-2',
      ].join('\n'),
      GBP,
    );
    expect(page.lines.map(shape)).toEqual([
      {
        name: 'PITD MEDJOOL DATE',
        itemNumber: '539496',
        quantity: 1,
        unitMinor: 899,
        lineMinor: 899,
        taxCode: 'Z',
        discountOf: null,
      },
      {
        name: 'IRC ORGANIC',
        itemNumber: '699135',
        quantity: 1,
        unitMinor: 450,
        lineMinor: -450,
        taxCode: 'Z',
        discountOf: 0,
      },
    ]);
  });

  it('reads a tax table with the gross amount instead of the net', () => {
    const page = readReceiptLayout('A 20.00% 120.00 20.00\nZ 0.00% 30.00 0.00', GBP);
    expect(page.totals.taxGroups).toEqual([
      { code: 'A', rateBasisPoints: 2000, netMinor: 10000, taxMinor: 2000, grossMinor: 12000 },
      { code: 'Z', rateBasisPoints: 0, netMinor: 3000, taxMinor: 0, grossMinor: 3000 },
    ]);
  });

  it('reads a tax table with net, tax, and gross', () => {
    const page = readReceiptLayout('B 5% 10.00 0.50 10.50', GBP);
    expect(page.totals.taxGroups).toEqual([
      { code: 'B', rateBasisPoints: 500, netMinor: 1000, taxMinor: 50, grossMinor: 1050 },
    ]);
  });

  it('closes the item list at the card slip, and keeps nothing of it', () => {
    const page = readReceiptLayout(
      [
        'BREAD',
        '123456 1x 1.00 1.00 Z',
        'AMOUNT: £1.00 - APPROVED',
        'Merchant ID: 12345678901234',
        'SOMETHING',
        '654321 1x 9.00 9.00 Z',
      ].join('\n'),
      GBP,
    );
    expect(page.lines).toHaveLength(1);
    expect(JSON.stringify(page)).not.toContain('12345678901234');
  });

  it('never throws and never keeps a long digit run as a name', () => {
    const page = readReceiptLayout('Trade 98106745615\n1x 2.00 2.00 Z', GBP);
    expect(page.lines[0]?.name).toBe('');
  });
});

describe('parseReceiptText keeps the draft and adds the layout', () => {
  it('reads the coupons on their items, the VAT on top, and the paid total', () => {
    const result = parseReceiptText(receiptText(), GBP);
    expect(result.draft.total_minor).toBe(45475);
    expect(result.draft.tax_minor).toBe(3274);
    expect(result.draft.discount_minor).toBe(0);
    expect(result.draft.items.reduce((n, i) => n + (i.coupon_minor ?? 0), 0)).toBe(5000);
    expect(result.draft.tax_included).toBe(false);
    expect(result.draft.items).toHaveLength(45);
    expect(result.warnings.some((w) => w.code === 'total_mismatch')).toBe(false);
    expect(result.layout.lines).toHaveLength(56);
  });
});

describe('mergeReceiptPages on 7 synthetic photos with OCR noise', () => {
  const pages = readPages(syntheticPages());

  /** Lines of the merge against the truth. The finger hides one item number in both photos. */
  function expectTruth(lines: readonly LayoutLine[]): void {
    const got = lines.map(shape);
    const want = TRUTH_LINES.map((l, i) => (i === 54 ? { ...l, itemNumber: null } : l));
    expect(got).toEqual(want);
  }

  it('each photo alone fails its checks or has none', () => {
    for (const page of pages) {
      const r = checkReceiptLayout(page.lines, page.totals, GBP);
      expect(r.checks.every((c) => c.ok) && r.checks.length > 2).toBe(false);
    }
  });

  it('finds the order, removes the overlaps, repairs, and every check passes', () => {
    const merged = mergeReceiptPages(pages, GBP);
    expect(merged.order).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expectTruth(merged.lines);
    expect(merged.pricesIncludeTax).toBe(false);
    expect(merged.totals.totalMinor).toBe(45475);
    expect(merged.checks.every((c) => c.ok)).toBe(true);
    expect(merged.seams.every((s) => s.matched >= 2)).toBe(true);
    const codes = merged.warnings.map((w) => w.code);
    expect(codes).toContain('seam_line_dropped');
    expect(codes).not.toContain('pages_not_overlapping');
    const repaired = merged.warnings.find((w) => w.code === 'tax_code_repaired');
    expect(repaired).toMatchObject({ line: 47, taxCode: 'Z' });
    expect(repaired?.message).toContain('MEDIUM EGGS 5 DZN 9.99');
    const dropped = merged.warnings.find((w) => w.code === 'seam_line_dropped');
    expect(dropped?.message).toContain('CHICKEN THIGHS 6.94');
  });

  it('gives the same lines for any input order, bottom first too', () => {
    for (const perm of [
      [6, 5, 4, 3, 2, 1, 0],
      [3, 0, 6, 1, 5, 2, 4],
    ]) {
      const merged = mergeReceiptPages(
        perm.map((i) => pages[i] as (typeof pages)[number]),
        GBP,
      );
      expect(merged.order.map((k) => perm[k])).toEqual([0, 1, 2, 3, 4, 5, 6]);
      expectTruth(merged.lines);
      expect(merged.checks.every((c) => c.ok)).toBe(true);
    }
  });

  it('says so when a photo is missing, with the exact numbers', () => {
    const without = pages.filter((_p, i) => i !== 3);
    const merged = mergeReceiptPages(without, GBP);
    const gap = merged.warnings.find((w) => w.code === 'pages_not_overlapping');
    expect(gap?.pages).toEqual([2, 3]);
    expect(gap?.message).toBe(
      'Photos may not overlap between photo 3 and photo 4: lines may be missing between them.',
    );
    const count = merged.warnings.find((w) => w.code === 'items_sold_mismatch');
    expect(count).toMatchObject({ expected: 45 });
    expect((count?.difference ?? 0) > 0).toBe(true);
    expect(merged.warnings.some((w) => w.code === 'total_mismatch')).toBe(true);
  });

  it('keeps no identifier of the card slip', () => {
    const text = JSON.stringify(mergeReceiptPages(pages, GBP));
    for (const secret of SECRETS) expect(text).not.toContain(secret);
  });
});

describe('mergeReceiptPages with repeated items', () => {
  const X = ['KS AGAVE 2X736ML', '1189671 1x 7.99 7.99 Z'];
  const F = ['FLAMIN CHICK 1.5KG', '3857 1x 9.99 9.99 Z'];
  const Fmisread = ['FLAMIN CHICK 1.5KG', '3857 1x 9.98 Z'];
  const J = ['JOE S MOZZ 1.6KG', '592207 1x 8.69 8.69 Z'];

  it('one matching line is no overlap', () => {
    const a = readReceiptLayout([...X, ...F].join('\n'), GBP);
    const b = readReceiptLayout([...F, ...J].join('\n'), GBP);
    const merged = mergeReceiptPages([a, b], GBP);
    expect(merged.warnings.map((w) => w.code)).toContain('pages_not_overlapping');
    expect(merged.lines).toHaveLength(4);
  });

  it('chooses the overlap that agrees with the printed count and total', () => {
    // The receipt: X F F F J. The upper photo ends in three F (the last one misread, with no
    // unit price to check it by), the lower starts at the second F. The best scored overlap
    // cuts the misread F at the photo edge and drops one F; the printed count and total refuse it.
    const a = readReceiptLayout([...X, ...F, ...F, ...Fmisread].join('\n'), GBP, 0);
    const b = readReceiptLayout(
      [...F, ...F, ...J, 'TOTAL 46.65', 'TOTAL NUMBER OF ITEMS SOLD = 5'].join('\n'),
      GBP,
      1,
    );
    const merged = mergeReceiptPages([a, b], GBP);
    expect(merged.lines.map((l) => l.lineMinor)).toEqual([799, 999, 999, 999, 869]);
    expect(merged.checks.every((c) => c.ok)).toBe(true);
    expect(merged.warnings.map((w) => w.code)).toEqual(['seam_ambiguous', 'line_amount_repaired']);
  });
});

describe('mergeReceiptPages with look-alike lines', () => {
  // Names one letter apart, item numbers and amounts one digit apart: near evidence on every
  // field for every pair. A seam match needs one field read exactly the same.
  const L = (k: number) => [`CHEDDAR 40${k}G`, `10000${k} 1x 4.1${k} 4.1${k} Z`];
  const page = (ks: number[], id: number) => readReceiptLayout(ks.flatMap(L).join('\n'), GBP, id);

  it('does not match two look-alike lines on near evidence alone', () => {
    const [one, two] = page([1, 2], 0).lines as [LayoutLine, LayoutLine];
    expect(seamSimilarity(one, two)).toBeLessThan(2.5);
    // One exact field is enough: here the amount, with the name and item number misread.
    expect(
      seamSimilarity(one, { ...two, lineMinor: one.lineMinor, unitMinor: null }),
    ).toBeGreaterThanOrEqual(2.5);
    expect(seamSimilarity(one, one)).toBeGreaterThanOrEqual(2.5);
  });

  it.each([
    [
      [1, 2, 3, 4],
      [3, 4, 5, 6],
    ],
    [
      [1, 2, 3, 4, 5],
      [4, 5, 6, 7, 8],
    ],
    [
      [2, 3, 4, 5, 6],
      [5, 6, 7, 8],
    ],
  ])('joins %j and %j at the right seam, in either order', (as, bs) => {
    const truth = [...new Set([...as, ...bs])].map((k) => 410 + k);
    const a = page(as, 0);
    const b = page(bs, 1);
    expect(mergeReceiptPages([a, b], GBP).lines.map((l) => l.lineMinor)).toEqual(truth);
    expect(mergeReceiptPages([b, a], GBP).lines.map((l) => l.lineMinor)).toEqual(truth);
  });
});

describe('checkReceiptLayout', () => {
  const line = (
    lineMinor: number,
    taxCode: string | null,
    extra: Partial<LayoutLine> = {},
  ): LayoutLine => ({
    name: 'ITEM',
    itemNumber: null,
    quantity: 1,
    unitMinor: null,
    lineMinor,
    altLineMinor: null,
    taxCode,
    discountOf: null,
    confidence: null,
    sourceLines: [],
    page: 0,
    doubtful: false,
    ...extra,
  });
  const totals = (over: Partial<LayoutTotals>): LayoutTotals => ({
    ...EMPTY_TOTALS,
    ...over,
  });

  it('says the prices include the tax when the lines add up to the amount paid', () => {
    const r = checkReceiptLayout(
      [line(1200, 'A'), line(500, 'Z')],
      totals({
        totalMinor: 1700,
        taxMinor: 200,
        taxGroups: [
          { code: 'A', rateBasisPoints: 2000, netMinor: 1000, taxMinor: 200, grossMinor: 1200 },
          { code: 'Z', rateBasisPoints: 0, netMinor: 500, taxMinor: 0, grossMinor: 500 },
        ],
      }),
      GBP,
    );
    expect(r.pricesIncludeTax).toBe(true);
    expect(r.checks.every((c) => c.ok)).toBe(true);
  });

  it('gives no code when two codes would balance the table', () => {
    const r = checkReceiptLayout(
      [line(500, null), line(500, null)],
      totals({
        totalExclMinor: 1000,
        taxGroups: [
          { code: 'A', rateBasisPoints: 2000, netMinor: 500, taxMinor: 100, grossMinor: 600 },
          { code: 'Z', rateBasisPoints: 0, netMinor: 500, taxMinor: 0, grossMinor: 500 },
        ],
      }),
      GBP,
    );
    expect(r.lines.map((l) => l.taxCode)).toEqual([null, null]);
    expect(r.warnings.filter((w) => w.code === 'tax_code_missing')).toHaveLength(2);
  });

  it('states each failed check with the exact numbers', () => {
    const r = checkReceiptLayout(
      [line(1000, 'Z'), line(-200, 'Z')],
      totals({ totalExclMinor: 900, itemsSold: 2, couponCount: 2, savingsMinor: 300 }),
      GBP,
    );
    expect(r.warnings.map((w) => [w.code, w.expected, w.actual, w.difference])).toEqual([
      ['total_missing', undefined, undefined, undefined],
      ['items_sold_mismatch', 2, 1, 1],
      ['total_mismatch', 900, 800, 100],
      ['coupon_count_mismatch', 2, 1, 1],
      ['savings_mismatch', 300, 200, 100],
    ]);
    expect(r.warnings[1]?.message).toBe(
      '1 items read, the receipt says 2 (1 missing). Coupons are not counted.',
    );
  });

  it('takes the second reading of an amount when it makes the total agree', () => {
    const r = checkReceiptLayout(
      [line(643, 'Z', { altLineMinor: 648 }), line(100, 'Z')],
      totals({ totalMinor: 748, itemsSold: 2 }),
      GBP,
    );
    expect(r.lines.map((l) => l.lineMinor)).toEqual([648, 100]);
    expect(r.warnings[0]).toMatchObject({
      code: 'line_amount_repaired',
      expected: 648,
      actual: 643,
    });
  });

  it('counts the quantity of each line toward the printed item count', () => {
    const r = checkReceiptLayout(
      [line(300, 'Z', { quantity: 3 }), line(100, 'Z'), line(-50, 'Z')],
      totals({ totalMinor: 350, itemsSold: 4 }),
      GBP,
    );
    expect(r.checks.find((c) => c.name === 'items_sold')).toEqual({
      name: 'items_sold',
      expected: 4,
      actual: 4,
      ok: true,
    });
  });

  it('tells the tax mode from the tax table rows when no total decides', () => {
    const r = checkReceiptLayout(
      [line(1200, 'A'), line(500, 'Z')],
      totals({
        taxGroups: [
          { code: 'A', rateBasisPoints: 2000, netMinor: 1000, taxMinor: 200, grossMinor: 1200 },
          { code: 'Z', rateBasisPoints: 0, netMinor: 500, taxMinor: 0, grossMinor: 500 },
        ],
      }),
      GBP,
    );
    expect(r.pricesIncludeTax).toBe(true);
  });

  it('takes the nearer total for the tax mode only when the lines are off by under a quarter of the gap', () => {
    // Before tax 1000, paid 1200: the gap between the two targets is 200.
    const mode = (sum: number) =>
      checkReceiptLayout(
        [line(sum, null)],
        totals({ totalMinor: 1200, totalExclMinor: 1000, taxMinor: 200 }),
        GBP,
      ).pricesIncludeTax;
    expect(mode(1000)).toBe(false);
    expect(mode(1049)).toBe(false);
    expect(mode(1050)).toBeNull();
    expect(mode(1151)).toBe(true);
    expect(mode(1150)).toBeNull();
  });

  it('links a coupon to the item above it, and warns for a coupon with none', () => {
    const r = checkReceiptLayout(
      [line(-100, 'Z'), line(500, 'Z'), line(-100, 'Z')],
      totals({}),
      GBP,
    );
    expect(r.lines.map((l) => l.discountOf)).toEqual([null, null, 1]);
    expect(r.warnings.map((w) => w.code)).toEqual(['total_missing', 'coupon_unlinked']);
  });
});

describe('lines read twice, or that only look like items', () => {
  const draftOf = (pages: readonly (string | OcrPage)[]) => {
    const read = pages.map((p, i) => readReceiptLayout(p, GBP, i));
    return layoutScanDraft(mergeReceiptPages(read, GBP), GBP);
  };

  it('gives the one item of a short receipt once when it is photographed twice', () => {
    // The fee is not read, so no printed number balances and none can choose the join.
    const ticket = ['RAIL TICKETS', '1 Adult Ticket price 22.15', 'TOTAL 22.54'].join('\n');
    const built = draftOf([ticket, ticket]);
    expect(built.draft.items.map((i) => i.line_minor)).toEqual([2215]);
  });

  it('leaves out the card slip amount of a second photo when the items already make the total', () => {
    const items = ['SHOP', 'Bread 1.50 A', 'Cheese 3.50 A', 'TOTAL 5.00'].join('\n');
    const slip = ['Contactless SALE', 'Amount 5.00', 'Verification Not Required'].join('\n');
    const built = draftOf([items, slip]);
    expect(built.draft.items.map((i) => i.name)).toEqual(['Bread', 'Cheese']);
    expect(built.mergeWarnings.map((w) => w.code)).toContain('line_not_item');
  });

  it('reads "TOTAL EXC VAT" as the total before tax, wherever it is printed', () => {
    const page = readReceiptLayout(
      [
        'TV 1x 136.40 136.40 A',
        'TOTAL INCL. VAT 163.68',
        'VAT Amount 27.28',
        'TOTAL(EXC .VAT 136.40',
      ].join('\n'),
      GBP,
    );
    expect(page.totals.taxMinor).toBe(2728);
    expect(page.totals.totalExclMinor).toBe(13640);
  });
});

describe('checkReceiptLayout on lines that only look like items', () => {
  const line = (lineMinor: number, extra: Partial<LayoutLine> = {}): LayoutLine => ({
    name: 'ITEM',
    itemNumber: null,
    quantity: 1,
    unitMinor: null,
    lineMinor,
    altLineMinor: null,
    taxCode: null,
    discountOf: null,
    confidence: null,
    sourceLines: [],
    page: 0,
    doubtful: false,
    ...extra,
  });
  const paid = (totalMinor: number, over: Partial<LayoutTotals> = {}): LayoutTotals => ({
    ...EMPTY_TOTALS,
    totalMinor,
    ...over,
  });

  it('leaves out a price with no name when the total agrees only without it', () => {
    const r = checkReceiptLayout([line(300), line(121, { name: '' }), line(200)], paid(500), GBP);
    expect(r.lines.map((l) => l.lineMinor)).toEqual([300, 200]);
    expect(r.warnings.map((w) => w.code)).toEqual(['line_not_item']);
  });

  it('keeps a price with no name when the total needs it', () => {
    const r = checkReceiptLayout([line(300), line(121, { name: '' })], paid(421), GBP);
    expect(r.lines.map((l) => l.lineMinor)).toEqual([300, 121]);
  });

  it('keeps a price with no name when no printed number tells', () => {
    const r = checkReceiptLayout([line(300), line(121, { name: '' })], EMPTY_TOTALS, GBP);
    expect(r.lines).toHaveLength(2);
  });

  it('drops a seam copy that takes the lines over the total, though no line set balances', () => {
    const r = checkReceiptLayout([line(2215), line(2215, { doubtful: true })], paid(2254), GBP);
    expect(r.lines.map((l) => l.lineMinor)).toEqual([2215]);
    expect(r.warnings.find((w) => w.code === 'seam_line_dropped')?.message).toContain(
      'more than the printed total',
    );
  });

  it('keeps a seam copy over the total when the printed item count needs it', () => {
    const lines = [line(899), line(899, { doubtful: true })];
    const r = checkReceiptLayout(lines, paid(1700, { itemsSold: 2 }), GBP);
    expect(r.lines).toHaveLength(2);
  });
});
