import { describe, expect, it } from 'vitest';
import {
  fuseReadings,
  mergeReceiptPages,
  PADDLE_READING,
  paperOutline,
  preparationSteps,
  prepareReceiptImage,
  prepareReceiptReadings,
  prepareReceiptView,
  RECEIPT_READINGS,
  readReceiptLayout,
  type GreyImage,
  type LayoutLine,
  type LayoutTotals,
  type ReceiptLayoutPage,
} from '../../src/receipt/index';
import { lookalikeCode, checkReceiptLayout } from '../../src/receipt/text/checks';
import { voteLines } from '../../src/receipt/text/fuse';
import { blurThreshold } from '../../src/receipt/text/image';
import {
  balancedGrey,
  findPaperEdges,
  rectifyPaper,
  rowSlopes,
  shearRows,
} from '../../src/receipt/text/paper';
import { readPriceWord } from '../../src/receipt/text/layout';
import { forcedChoices, MAX_REPAIR_CHOICES } from '../../src/receipt/text/repair';
import { lineSimilarity, LINE_MATCH_MIN, nameRatio } from '../../src/receipt/text/similarity';

/*
 * The photo preparation and the second readings, on synthetic pictures and lines only.
 */

const GBP = { currency: 'GBP', locale: 'en' } as const;

/**
 * The full preparation of a synthetic photo takes about a second alone and several on a busy
 * machine: more than the default limit of 5 seconds.
 */
const PICTURE_TIMEOUT_MS = 30_000;

/** Paper edges of the synthetic photo: x of the left and right edge at row y. */
const left = (y: number): number => 100 - y * 0.05;
const right = (y: number): number => 300 + y * 0.05;

/**
 * A synthetic photo: a dark table, a sheet of paper that widens towards the bottom (taken at a
 * slant), black print rows, and a blue pen stroke.
 */
function photo(width = 400, height = 600): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      let c: [number, number, number] = [60, 55, 50];
      const onPaper = y >= 40 && y < 560 && x >= left(y) && x < right(y);
      if (onPaper) {
        c = [235, 232, 228];
        // Print: a row of black bars every 40 rows, 6 rows high.
        if ((y - 60) % 40 < 6 && y > 60 && x > left(y) + 20 && x < right(y) - 20 && x % 9 < 6)
          c = [20, 20, 20];
        // A blue pen stroke across rows 300 to 303, between the print rows.
        if (y >= 318 && y < 322 && x > 150 && x < 250) c = [50, 70, 200];
      }
      rgba[i] = c[0];
      rgba[i + 1] = c[1];
      rgba[i + 2] = c[2];
      rgba[i + 3] = 255;
    }
  }
  return rgba;
}

const at = (image: GreyImage, x: number, y: number): number =>
  image.data[y * image.width + x] ?? -1;

describe('findPaperEdges', () => {
  it('finds both edges of a slanted sheet', () => {
    const edges = findPaperEdges(photo(), 400, 600);
    expect(edges).not.toBeNull();
    if (edges === null) return;
    for (const y of [100, 300, 500]) {
      expect(Math.abs(edges.left.a + edges.left.b * y - left(y))).toBeLessThan(12);
      expect(Math.abs(edges.right.a + edges.right.b * y - right(y))).toBeLessThan(12);
    }
    expect(edges.y0).toBeLessThan(80);
    expect(edges.y1).toBeGreaterThan(520);
  });

  it('finds nothing in a picture with no paper', () => {
    const rgba = new Uint8ClampedArray(200 * 200 * 4).fill(90);
    expect(findPaperEdges(rgba, 200, 200)).toBeNull();
  });
});

describe('balancedGrey', () => {
  it('keeps the print black and takes out the blue pen when asked', () => {
    const rgba = photo();
    const kept = balancedGrey(rgba, 400, 600, { removeInk: false });
    const removed = balancedGrey(rgba, 400, 600, { removeInk: true });
    expect(at(kept, 200, 320)).toBeLessThan(160);
    expect(at(removed, 200, 320)).toBeGreaterThan(200);
    // A print bar (row 100 is a print row, x 207 is inside a bar).
    expect(at(removed, 207, 102)).toBeLessThan(80);
    expect(at(removed, 200, 200)).toBeGreaterThan(200);
  });
});

describe('rectifyPaper', () => {
  it('makes the paper the asked width with a white border, the print still level', () => {
    const rgba = photo();
    const edges = findPaperEdges(rgba, 400, 600);
    if (edges === null) throw new Error('no paper');
    const grey = balancedGrey(rgba, 400, 600, { removeInk: false });
    const { image, scaleTop, scaleBottom } = rectifyPaper(grey, edges, { width: 300, border: 10 });
    expect(image.width).toBe(320);
    // The paper is wider at the bottom of the photo, so the print is scaled up more at the top.
    expect(scaleTop).toBeGreaterThan(scaleBottom);
    // The border is white.
    for (let y = 0; y < image.height; y += 37) expect(at(image, 2, y)).toBe(255);
    // Every print row is level: each dark row is dark across the middle of the paper.
    let darkRows = 0;
    for (let y = 0; y < image.height; y += 1) {
      let dark = 0;
      for (let x = 60; x < 260; x += 1) if (at(image, x, y) < 128) dark += 1;
      if (dark > 60) darkRows += 1;
    }
    expect(darkRows).toBeGreaterThan(20);
  });
});

describe('rowSlopes and shearRows', () => {
  it('level rows of print that slope', () => {
    const width = 400;
    const height = 300;
    const data = new Uint8Array(width * height).fill(255);
    const slope = 0.03;
    for (let r = 0; r < 6; r += 1) {
      for (let x = 20; x < 380; x += 1) {
        if (x % 9 > 5) continue;
        const y0 = 30 + r * 40 + Math.round(slope * x);
        for (let y = y0; y < y0 + 6; y += 1) data[y * width + x] = 0;
      }
    }
    const image = { width, height, data };
    const slopes = rowSlopes(image, 120, 0.06);
    expect(slopes).toHaveLength(height);
    expect(Math.abs((slopes[150] ?? 0) - slope)).toBeLessThan(0.01);
    const level = shearRows(image, slopes);
    // After the shear, the first row of print starts on about the same row at both ends.
    const firstDark = (img: GreyImage, x: number): number => {
      for (let y = 0; y < img.height; y += 1) if (at(img, x, y) < 128) return y;
      return -1;
    };
    expect(Math.abs(firstDark(image, 21) - firstDark(image, 372))).toBeGreaterThan(8);
    expect(Math.abs(firstDark(level, 21) - firstDark(level, 372))).toBeLessThan(3);
  });
});

describe('blurThreshold', () => {
  it('gives black on white, drops a lone dot, and keeps a stroke', () => {
    const width = 20;
    const height = 10;
    const data = new Uint8Array(width * height).fill(240);
    data[2 * width + 3] = 0; // a lone dot
    for (let y = 4; y < 9; y += 1) for (let x = 10; x < 13; x += 1) data[y * width + x] = 10;
    const out = blurThreshold({ width, height, data }, 170);
    expect(new Set(out.data)).toEqual(new Set([0, 255]));
    expect(at(out, 3, 2)).toBe(255);
    expect(at(out, 11, 6)).toBe(0);
  });
});

describe('prepareReceiptReadings and prepareReceiptImage', { timeout: PICTURE_TIMEOUT_MS }, () => {
  it('gives one straight picture per reading, the paper found once', () => {
    const rgba = photo();
    const r = prepareReceiptReadings(rgba, 400, 600, RECEIPT_READINGS);
    expect(r.edges).not.toBeNull();
    expect(r.images).toHaveLength(RECEIPT_READINGS.length);
    // The third reading is wider than the first.
    expect(r.images[2]?.width ?? 0).toBeGreaterThan(r.images[0]?.width ?? 0);
    for (const image of r.images) expect(new Set(image.data)).toEqual(new Set([0, 255]));
    // By default, the first reading only.
    expect(prepareReceiptReadings(rgba, 400, 600).images).toHaveLength(1);
  });

  it('falls back to the earlier preparation with no paper, and when asked', () => {
    const flat = new Uint8ClampedArray(200 * 200 * 4).fill(90);
    const r = prepareReceiptReadings(flat, 200, 200, RECEIPT_READINGS.slice(0, 2));
    expect(r.edges).toBeNull();
    expect(r.images).toHaveLength(2);
    expect(prepareReceiptImage(flat, 200, 200).straightened).toBe(false);
    const rgba = photo();
    expect(prepareReceiptImage(rgba, 400, 600).straightened).toBe(true);
    const old = prepareReceiptImage(rgba, 400, 600, { straighten: false });
    expect(old.straightened).toBe(false);
    expect(old.scale).toBeLessThanOrEqual(3);
  });
});

describe(
  'the preparation of the PaddleOCR reader, and the view of a prepared photo',
  { timeout: PICTURE_TIMEOUT_MS },
  () => {
    it('gives the straightened grey with no threshold, and leaves the thresholded readings as they were', () => {
      const rgba = photo();
      const [paddle, thresholded] = prepareReceiptReadings(rgba, 400, 600, [
        PADDLE_READING,
        RECEIPT_READINGS[0] ?? {},
      ]).images;
      // Grey: more than two levels. The thresholded one: black and white only.
      expect(new Set(paddle?.data).size).toBeGreaterThan(2);
      expect(new Set(thresholded?.data)).toEqual(new Set([0, 255]));
      expect(paddle?.width).toBe(thresholded?.width);
      // The same pictures as before the option existed.
      const before = prepareReceiptReadings(rgba, 400, 600, RECEIPT_READINGS.slice(0, 1)).images[0];
      expect(before?.data).toEqual(thresholded?.data);
    });

    it('keeps the contrast of the straightened paper when asked', () => {
      const rgba = photo();
      const [stretched, flat] = prepareReceiptReadings(rgba, 400, 600, [
        PADDLE_READING,
        { ...PADDLE_READING, contrast: false },
      ]).images;
      expect(flat?.data).not.toEqual(stretched?.data);
      const darkest = (image: GreyImage | undefined) =>
        (image?.data ?? new Uint8Array()).reduce((m, v) => Math.min(m, v), 255);
      expect(darkest(flat)).toBeGreaterThan(darkest(stretched));
    });

    it('gives the picture the reader would read, the paper outline on the photo, and the steps', () => {
      const rgba = photo();
      const view = prepareReceiptView(rgba, 400, 600, PADDLE_READING);
      const read = prepareReceiptReadings(rgba, 400, 600, [PADDLE_READING]);
      expect(view.image.data).toEqual(read.images[0]?.data);
      expect(view.steps).toEqual([
        'grey_balanced',
        'paper_straightened',
        'contrast',
        'rows_levelled',
      ]);
      const outline = view.outline ?? [];
      expect(outline).toHaveLength(4);
      // Near the drawn paper (within a cell of the paper map, 16 px): top left about (98, 40),
      // bottom right about (328, 560).
      const near = (a: number | undefined, b: number) =>
        expect(Math.abs((a ?? 0) - b)).toBeLessThan(16);
      near(outline[0]?.x, left(40));
      near(outline[0]?.y, 40);
      near(outline[2]?.x, right(560));
      near(outline[2]?.y, 560);
      expect(
        paperOutline(read.edges ?? { left: { a: 0, b: 0 }, right: { a: 0, b: 0 }, y0: 0, y1: 0 }),
      ).toEqual(outline);
    });

    it('names every step, and the earlier preparation when no paper is found', () => {
      expect(preparationSteps(RECEIPT_READINGS[1] ?? {}, true)).toEqual([
        'grey_balanced',
        'pen_removed',
        'paper_straightened',
        'contrast',
        'rows_levelled',
        'threshold',
      ]);
      const flat = new Uint8ClampedArray(200 * 200 * 4).fill(90);
      const view = prepareReceiptView(flat, 200, 200);
      expect(view.outline).toBeNull();
      expect(view.steps).toEqual(['grey', 'paper_cropped', 'shade_evened', 'contrast', 'scaled']);
    });
  },
);

describe('forcedChoices', () => {
  it('takes the only set of choices that balances', () => {
    const r = forcedChoices([[300], [500], [-700]], [800]);
    expect(r).toEqual({ solutions: 1, open: false, forced: [0, 1] });
  });

  it('takes only what every balancing set shares', () => {
    // Choices 0 and 1, or 0 and 2, both balance: only 0 is forced.
    const r = forcedChoices(
      [
        [100, 1],
        [200, 0],
        [200, 0],
      ],
      [300, 1],
    );
    expect(r.solutions).toBe(2);
    expect(r.forced).toEqual([0]);
  });

  it('forces nothing when nothing balances, or when there are too many choices', () => {
    expect(forcedChoices([[300]], [800])).toEqual({ solutions: 0, open: false, forced: [] });
    const many = Array.from({ length: MAX_REPAIR_CHOICES + 1 }, (_x, k) => [k + 1]);
    expect(forcedChoices(many, [3]).open).toBe(true);
  });
});

const line = (over: Partial<LayoutLine> = {}): LayoutLine => ({
  name: 'ITEM',
  itemNumber: null,
  quantity: 1,
  unitMinor: null,
  lineMinor: 100,
  altLineMinor: null,
  taxCode: 'Z',
  discountOf: null,
  confidence: null,
  sourceLines: [],
  page: 0,
  doubtful: false,
  ...over,
});

const noTotals: LayoutTotals = {
  totalMinor: null,
  totalExclMinor: null,
  taxMinor: null,
  paymentMinor: null,
  itemsSold: null,
  savingsMinor: null,
  couponCount: null,
  taxGroups: [],
};

const page = (lines: LayoutLine[], totals: Partial<LayoutTotals> = {}): ReceiptLayoutPage => ({
  lines,
  totals: { ...noTotals, ...totals },
  hasEnd: Object.keys(totals).length > 0,
  codedRows: lines.length,
});

describe('voteLines', () => {
  it('takes each field from most readings, and keeps the runner-up amount', () => {
    const voted = voteLines([
      line({ name: 'PORK BELLY', itemNumber: '123456', lineMinor: 999 }),
      line({ name: 'P0RK BELLY', itemNumber: '123456', lineMinor: 993 }),
      line({ name: 'PORK BELLY', itemNumber: '128456', lineMinor: 999, taxCode: '7' }),
    ]);
    expect(voted).toMatchObject({
      name: 'PORK BELLY',
      itemNumber: '123456',
      lineMinor: 999,
      altLineMinor: 993,
      taxCode: 'Z',
    });
  });

  it('counts the unit price times the quantity as a reading of the amount', () => {
    const voted = voteLines([
      line({ lineMinor: 643, unitMinor: 648 }),
      line({ lineMinor: 648, unitMinor: 648 }),
    ]);
    expect(voted.lineMinor).toBe(648);
  });
});

describe('fuseReadings', () => {
  it('returns a single reading as it is', () => {
    const one = page([line()]);
    expect(fuseReadings([one])).toBe(one);
  });

  it('pairs the lines of two readings and adds the lines only one has', () => {
    const a = page([
      line({ name: 'BREAD', itemNumber: '111111', lineMinor: 120 }),
      line({ name: 'MILK', itemNumber: '222222', lineMinor: 95 }),
    ]);
    const b = page([
      line({ name: 'BREAD', itemNumber: '111111', lineMinor: 120 }),
      line({ name: 'EGGS', itemNumber: '333333', lineMinor: 210 }),
      line({ name: 'MILK', itemNumber: '222222', lineMinor: 93 }),
    ]);
    const fused = fuseReadings([a, b]);
    expect(fused.lines.map((l) => l.name)).toEqual(['BREAD', 'EGGS', 'MILK']);
  });

  it('with three readings, drops a line with no number that only one has', () => {
    const base = [
      line({ name: 'BREAD', itemNumber: '111111', lineMinor: 120 }),
      line({ name: 'MILK', itemNumber: '222222', lineMinor: 95 }),
    ];
    const noisy = page([
      base[0] as LayoutLine,
      line({ name: 'XX', lineMinor: 777 }),
      base[1] as LayoutLine,
    ]);
    const fused = fuseReadings([noisy, page(base), page(base)]);
    expect(fused.lines.map((l) => l.name)).toEqual(['BREAD', 'MILK']);
    expect(fuseReadings([noisy, page(base), page(base)], { dropLonely: false }).lines).toHaveLength(
      3,
    );
  });

  it('picks the tax table cells whose column adds up to the printed total', () => {
    const group = (netMinor: number) => ({
      code: 'Z',
      rateBasisPoints: 0,
      netMinor,
      taxMinor: 0,
      grossMinor: netMinor,
    });
    const groupA = {
      code: 'A',
      rateBasisPoints: 2000,
      netMinor: 1000,
      taxMinor: 200,
      grossMinor: 1200,
    };
    const t = (z: number) => ({
      totalExclMinor: 3500,
      taxMinor: 200,
      taxGroups: [groupA, group(z)],
    });
    // Two readings say 1500 for Z, one says 2500; only 2500 makes the nets add up to 3500.
    const fused = fuseReadings([
      page([line()], t(1500)),
      page([line()], t(1500)),
      page([line()], t(2500)),
    ]);
    expect(fused.totals.taxGroups.map((g) => g.netMinor)).toEqual([1000, 2500]);
  });
});

describe('similarity', () => {
  it('matches a name cut at the edge of a photo, and the same line read twice', () => {
    expect(nameRatio('IRC SKIN1004 CENTE', 'SKIN1004 CENTELLA')).toBeGreaterThan(0.6);
    const a = line({ name: 'CHICKEN THIGHS', itemNumber: '1243', lineMinor: 648 });
    expect(lineSimilarity(a, { ...a, lineMinor: 643, altLineMinor: 648 })).toBeGreaterThanOrEqual(
      LINE_MATCH_MIN,
    );
    expect(lineSimilarity(a, { ...a, lineMinor: -648 })).toBeLessThan(LINE_MATCH_MIN);
  });
});

describe('tax codes read as another letter', () => {
  it('maps a code to the one table code that it looks like', () => {
    expect(lookalikeCode('7', ['A', 'Z'])).toBe('Z');
    expect(lookalikeCode('4', ['A', 'Z'])).toBe('A');
    expect(lookalikeCode('a', ['A', 'Z'])).toBe('A');
    expect(lookalikeCode('Q', ['A', 'Z'])).toBeNull();
  });

  it('repairs the codes of the lines before the sums, with a warning', () => {
    const r = checkReceiptLayout(
      [line({ lineMinor: 500, taxCode: '7' }), line({ lineMinor: 1000, taxCode: 'A' })],
      {
        ...noTotals,
        totalExclMinor: 1500,
        taxGroups: [
          { code: 'A', rateBasisPoints: 2000, netMinor: 1000, taxMinor: 200, grossMinor: 1200 },
          { code: 'Z', rateBasisPoints: 0, netMinor: 500, taxMinor: 0, grossMinor: 500 },
        ],
      },
      { currency: 'GBP' },
    );
    expect(r.lines[0]?.taxCode).toBe('Z');
    expect(r.warnings.map((w) => w.code)).toContain('tax_code_repaired');
    expect(r.checks.every((c) => c.ok)).toBe(true);
  });
});

describe('mergeReceiptPages repairs the totals block', () => {
  const lines = [
    line({ itemNumber: '100001', lineMinor: 1000, taxCode: 'A' }),
    line({ itemNumber: '100002', lineMinor: 500, taxCode: 'A' }),
    line({ itemNumber: '100003', lineMinor: 700, taxCode: 'Z' }),
  ];

  it('renames a table code that no line has, and derives the total the payment confirms', () => {
    const merged = mergeReceiptPages(
      [
        page(lines, {
          totalExclMinor: 2200,
          taxMinor: 300,
          paymentMinor: 2500,
          taxGroups: [
            { code: 'F', rateBasisPoints: 2000, netMinor: 1500, taxMinor: 300, grossMinor: 1800 },
            { code: 'Z', rateBasisPoints: 0, netMinor: 700, taxMinor: 0, grossMinor: 700 },
          ],
        }),
      ],
      { currency: 'GBP' },
    );
    const codes = merged.warnings.map((w) => w.code);
    expect(codes).toContain('tax_table_code_repaired');
    expect(codes).toContain('total_derived');
    expect(merged.totals.totalMinor).toBe(2500);
    expect(merged.totals.taxGroups.map((g) => g.code)).toEqual(['A', 'Z']);
    expect(merged.checks.every((c) => c.ok)).toBe(true);
  });

  it('leaves out a line with no item number where the others have one, with a warning', () => {
    const numbered = Array.from({ length: 12 }, (_x, k) =>
      line({ itemNumber: String(200000 + k), lineMinor: 100 + k }),
    );
    const merged = mergeReceiptPages(
      [
        page([
          ...numbered.slice(0, 6),
          line({ name: 'wy 219%', lineMinor: 4262 }),
          ...numbered.slice(6),
        ]),
      ],
      { currency: 'GBP' },
    );
    expect(merged.lines).toHaveLength(12);
    expect(merged.warnings.map((w) => w.code)).toContain('line_unnumbered_dropped');
    // Under 10 lines the share of numbered lines is not trusted: nothing is left out.
    const short = [...numbered.slice(0, 5), line({ name: 'wy 219%', lineMinor: 4262 })];
    expect(mergeReceiptPages([page(short)], { currency: 'GBP' }).lines).toHaveLength(6);
  });

  it('keeps lines with no number on a receipt that prints none', () => {
    const plain = Array.from({ length: 12 }, (_x, k) => line({ lineMinor: 100 + k }));
    expect(mergeReceiptPages([page(plain)], { currency: 'GBP' }).lines).toHaveLength(12);
  });

  it('keeps a table code that one line alone contradicts', () => {
    const merged = mergeReceiptPages(
      [
        page([lines[0] as LayoutLine, lines[2] as LayoutLine], {
          taxGroups: [
            { code: 'F', rateBasisPoints: 2000, netMinor: 1000, taxMinor: 200, grossMinor: 1200 },
            { code: 'Z', rateBasisPoints: 0, netMinor: 700, taxMinor: 0, grossMinor: 700 },
          ],
        }),
      ],
      { currency: 'GBP' },
    );
    expect(merged.totals.taxGroups.map((g) => g.code)).toEqual(['F', 'Z']);
    expect(merged.warnings.map((w) => w.code)).not.toContain('tax_table_code_repaired');
  });

  it('derives a missing total from the tax table, but never replaces a printed one on the table alone', () => {
    const table = {
      totalExclMinor: 2200,
      taxMinor: 300,
      taxGroups: [
        { code: 'A', rateBasisPoints: 2000, netMinor: 1500, taxMinor: 300, grossMinor: 1800 },
        { code: 'Z', rateBasisPoints: 0, netMinor: 700, taxMinor: 0, grossMinor: 700 },
      ],
    };
    const total = (printed: number | null) =>
      mergeReceiptPages([page(lines, { ...table, totalMinor: printed })], { currency: 'GBP' })
        .totals.totalMinor;
    expect(total(null)).toBe(2500);
    expect(total(2600)).toBe(2600);
  });
});

describe('mergeReceiptPages at a seam', () => {
  // Lines that share no field, so only the same line matches itself.
  const STOCK = [
    ['BREAD', '118204', 129],
    ['MILK', '254391', 347],
    ['EGGS', '370856', 586],
    ['APPLES', '493027', 712],
    ['CHEESE', '561748', 953],
    ['BUTTER', '682519', 1268],
    ['COFFEE', '749163', 1474],
    ['ORANGES', '835672', 1839],
  ] as const;
  const item = (k: number, over: Partial<LayoutLine> = {}): LayoutLine => {
    const [name, itemNumber, lineMinor] = STOCK[k - 1] as (typeof STOCK)[number];
    return line({ name, itemNumber, lineMinor, ...over });
  };
  const noise = line({ name: 'SMUDGE', itemNumber: '907030', lineMinor: 4321 });
  const names = (lines: readonly LayoutLine[]) => lines.map((l) => l.name);
  const stock = (...ks: number[]) => ks.map((k) => STOCK[k - 1]?.[0]);

  it('drops a line only the upper photo has in its last two lines, where the lower one shows the place', () => {
    const upper = page([item(1), item(2), item(3), item(4), noise, item(5)]);
    const lower = page([item(3), item(4), item(5), item(6), item(7)]);
    const merged = mergeReceiptPages([upper, lower], GBP);
    expect(names(merged.lines)).toEqual(stock(1, 2, 3, 4, 5, 6, 7));
    expect(merged.warnings.filter((w) => w.code === 'seam_line_dropped')).toHaveLength(1);
  });

  it('drops a line only the lower photo has in its first two lines, and keeps one further in as doubtful', () => {
    const upper = page([item(1), item(2), item(3), item(4), item(5), item(6), item(7)]);
    const edge = page([item(3), noise, item(4), item(5), item(6), item(7), item(8)]);
    expect(names(mergeReceiptPages([upper, edge], GBP).lines)).toEqual(
      stock(1, 2, 3, 4, 5, 6, 7, 8),
    );
    const inside = page([item(3), item(4), item(5), noise, item(6), item(7), item(8)]);
    const merged = mergeReceiptPages([upper, inside], GBP);
    expect(names(merged.lines)).toEqual([...stock(1, 2, 3, 4, 5), 'SMUDGE', ...stock(6, 7, 8)]);
    expect(merged.warnings.map((w) => w.code)).toContain('seam_line_kept');
  });

  it('makes a name cut at the photo edge whole, but not one with noise around it', () => {
    const upper = page([item(1), item(2), item(3, { name: 'PORK BELL' })]);
    const lower = page([item(2), item(3, { name: 'PORK BELLY' }), item(4)]);
    expect(mergeReceiptPages([upper, lower], GBP).lines[2]?.name).toBe('PORK BELLY');
    const noisy = page([item(2), item(3, { name: 'Ee PORK BELL 0.50 wy' }), item(4)]);
    expect(mergeReceiptPages([upper, noisy], GBP).lines[2]?.name).toBe('PORK BELL');
  });

  it('takes a totals field from the lower photo when two photos read it differently', () => {
    const upper = page([item(1), item(2), item(3), item(4)], { totalMinor: 2700 });
    const lower = page([item(3), item(4), item(5), item(6), item(7)], { totalMinor: 2800 });
    for (const input of [
      [upper, lower],
      [lower, upper],
    ]) {
      expect(mergeReceiptPages(input, GBP).totals.totalMinor).toBe(2800);
    }
  });
});

describe('the layout reader', () => {
  it('reads a code digit glued to the amount', () => {
    expect(readPriceWord('6.941', 2, ['.', ','])).toEqual({
      minor: 694,
      negative: false,
      code: '1',
    });
  });

  it('reads a coupon whose word is misread by one letter', () => {
    const p = readReceiptLayout(
      ['BREAD', '123456 1x 2.00 2.00 Z', 'Couron', '654321 0.50-Z'].join('\n'),
      GBP,
    );
    expect(p.lines.map((l) => l.lineMinor)).toEqual([200, -50]);
  });

  it('reads a TOTAL keyword glued to the next word', () => {
    const p = readReceiptLayout(
      ['BREAD', '123456 1x 2.00 2.00 Z', 'TOTALCEXCL VAT) 2.00'].join('\n'),
      GBP,
    );
    expect(p.totals.totalExclMinor).toBe(200);
  });

  it('does not read a tax row with no table header above it', () => {
    const p = readReceiptLayout(['BREAD', '123456 1x 2.00 2.00 Z', 'A 20% 2.00'].join('\n'), GBP);
    expect(p.totals.taxGroups).toEqual([]);
  });
});
