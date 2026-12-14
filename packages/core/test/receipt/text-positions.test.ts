import { describe, expect, it } from 'vitest';
import {
  fromStoredBox,
  fuseReadings,
  layoutScanDraft,
  mergeReceiptPages,
  parseReceiptText,
  readReceiptLayout,
  rebaseBox,
  receiptCrop,
  stackStrips,
  toStoredBox,
  type NormBox,
  type OcrLine,
  type OcrPage,
} from '../../src/index';
import { betterPlace, edgeDistance, RECEIPT_CROP_MARGIN } from '../../src/receipt/text/position';
import { syntheticPages, TRUTH } from './fixtures/uk-warehouse-pages';

/*
 * Positions of scanned lines (02 Architecture 13.5, 04 Algorithms 3.12): every line keeps the
 * photo it was read from and a normalised box on that photo, through the fuse of readings and the
 * merge of overlapping photos, and the box covers the printed rows of that item.
 */

const GBP = { currency: 'GBP', locale: 'en' } as const;
const WIDTH = 1200;

/** The synthetic photos with the size of their pictures, as the reader gives it. */
function sizedPages(): OcrPage[] {
  return syntheticPages().map((p) => {
    const bottom = Math.max(...p.lines.map((l) => l.bbox?.y1 ?? 0));
    return { ...p, width: WIDTH, height: bottom + 40 };
  });
}

const pages = sizedPages();
const read = pages.map((p, i) => readReceiptLayout(p, GBP, i));

/** The OCR lines of a photo whose text holds `needle`. */
function rowsWith(page: OcrPage, needle: string): OcrLine[] {
  return page.lines.filter((l) => l.text.includes(needle));
}

/** The middle height of an OCR line in normalised units of its photo. */
function mid(page: OcrPage, line: OcrLine): number {
  const b = line.bbox as NonNullable<OcrLine['bbox']>;
  return (b.y0 + b.y1) / 2 / (page.height as number);
}

const inside = (box: NormBox, y: number) => box.y0 <= y && y <= box.y1;

describe('positions of one photo', () => {
  it('gives each line a box over both of its printed rows', () => {
    const page = pages[1] as OcrPage;
    const layout = read[1];
    expect(layout?.aspect).toBeCloseTo((page.height as number) / WIDTH, 6);
    const truth = TRUTH.lines.find((l) => l.itemNumber === '576846');
    const line = layout?.lines.find((l) => l.itemNumber === '576846');
    expect(line?.place?.page).toBe(1);
    const box = line?.place?.box as NormBox;
    const name = rowsWith(page, truth?.name ?? '?')[0] as OcrLine;
    const code = rowsWith(page, '576846')[0] as OcrLine;
    expect(inside(box, mid(page, name))).toBe(true);
    expect(inside(box, mid(page, code))).toBe(true);
    // Left text and right price are both inside.
    expect(box.x0).toBeLessThan(0.06);
    expect(box.x1).toBeGreaterThan(0.55);
  });

  it('gives no position without a picture size', () => {
    const plain = readReceiptLayout(syntheticPages()[1] as OcrPage, GBP, 1);
    expect(plain.lines.every((l) => l.place === null)).toBe(true);
    expect(plain.aspect).toBeNull();
    expect(plain.totalsEnd).toBeNull();
  });

  it('finds the bottom of the totals block above the card slip', () => {
    const page = pages[6] as OcrPage;
    const end = read[6]?.totalsEnd as number;
    const total = rowsWith(page, 'TOTAL(INCL')[0] as OcrLine;
    const pan = rowsWith(page, 'Pan:')[0] as OcrLine;
    expect(end).toBeGreaterThanOrEqual(mid(page, total));
    expect(end).toBeLessThan(((pan.bbox?.y0 ?? 0) as number) / (page.height as number));
  });

  it('keeps the item count row in the totals block when its number was misread', () => {
    const texts = [
      'FUSILLI 1KG',
      '100706 1x 2.15 2.15 Z',
      'TOTAL(INCL. VAT) 2.15',
      'TOTAL NUMBER OF ITEMS SOLD = G',
      'CARD PAYMENT',
    ];
    const lines = texts.map((text, i) => ({
      text,
      confidence: 95,
      bbox: { x0: 40, y0: 50 + i * 90, x1: 960, y1: 102 + i * 90 },
    }));
    const layout = readReceiptLayout({ lines, width: 1000, height: 600 }, GBP);
    // The count row ends at 372 of 600 pixels. The payment row below it stays out.
    expect(layout.totalsEnd).toBeCloseTo(372 / 600, 5);
    expect(layout.totals.itemsSold).toBeNull();
  });

  it('keeps the item count row in the totals block when the reader cut it into two pieces', () => {
    // The browser reader read the count row of a drawn screenshot as two pieces on one height:
    // the first lost the word OF, the second starts inside NUMBER.
    const box = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 });
    const lines = [
      { text: 'FUSILLI 1KG', bbox: box(65, 874, 570, 939) },
      { text: '100706 1x 2.15 2.15 Z', bbox: box(64, 1000, 1427, 1083) },
      { text: '**** TOTAL(INCl. VAT) 2.15', bbox: box(62, 1137, 1420, 1209) },
      { text: 'TOTAL NUMBER ITEMS', bbox: box(61, 1274, 1044, 1337) },
      { text: 'R OF SOLD = 1', bbox: box(596, 1275, 1448, 1338) },
      { text: 'CARD PAYMENT', bbox: box(64, 1673, 611, 1737) },
      { text: 'VISA **** **** **** 4821', bbox: box(58, 1805, 1170, 1872) },
    ].map((l) => ({ ...l, confidence: 90 }));
    const layout = readReceiptLayout({ lines, width: 1480, height: 2279 }, GBP);
    expect(layout.totals.totalMinor).toBe(215);
    // Both pieces are in the block, the payment row below them is not.
    expect(layout.totalsEnd).toBeCloseTo(1338 / 2279, 5);
    // The same, with the piece that is no count row first on the line.
    const swapped = lines.map((l) =>
      l.text === 'R OF SOLD = 1' ? { ...l, bbox: box(596, 1272, 1448, 1336) } : l,
    );
    const other = readReceiptLayout({ lines: swapped, width: 1480, height: 2279 }, GBP);
    expect(other.totalsEnd).toBeCloseTo(1337 / 2279, 5);
  });

  it('keeps the positions through a fuse of readings of the same photo', () => {
    const page = pages[2] as OcrPage;
    const scaled: OcrPage = {
      width: WIDTH * 2,
      height: (page.height as number) * 2,
      lines: page.lines.map((l) => {
        const b = l.bbox as NonNullable<OcrLine['bbox']>;
        return { ...l, bbox: { x0: b.x0 * 2, y0: b.y0 * 2, x1: b.x1 * 2, y1: b.y1 * 2 } };
      }),
    };
    const fused = fuseReadings([
      readReceiptLayout(page, GBP, 2),
      readReceiptLayout(scaled, GBP, 2),
    ]);
    expect(fused.aspect).toBeCloseTo(read[2]?.aspect as number, 6);
    const alone = read[2]?.lines ?? [];
    let same = 0;
    for (const line of fused.lines) {
      const own = alone.find((l) => l.sourceLines.join() === line.sourceLines.join());
      if (own?.place == null) continue;
      expect(line.place?.box.y0).toBeCloseTo(own.place.box.y0, 6);
      expect(line.place?.box.y1).toBeCloseTo(own.place.box.y1, 6);
      same += 1;
    }
    expect(same).toBeGreaterThan(10);
    expect(fused.lines.filter((l) => l.place != null).length).toBeGreaterThan(10);
  });
});

describe('positions through the merge of 7 overlapping photos', () => {
  const merged = mergeReceiptPages(read, GBP);

  it('gives every merged line a place on a photo that shows its rows', () => {
    let checked = 0;
    for (const line of merged.lines) {
      const place = line.place;
      expect(place, line.name).not.toBeNull();
      if (place === null || place === undefined) continue;
      const page = pages[place.page] as OcrPage;
      // A row inside the box shows the item: its price, or the end of its number (OCR may cut
      // the start).
      const price = (Math.abs(line.lineMinor) / 100).toFixed(2);
      const tail = line.itemNumber?.slice(-4) ?? price;
      const rows = page.lines.filter(
        (l) => l.bbox != null && (l.text.includes(tail) || l.text.includes(price)),
      );
      expect(
        rows.some((c) => inside(place.box, mid(page, c))),
        `${line.name} on photo ${place.page + 1}`,
      ).toBe(true);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(30);
  });

  it('keeps the better placed reading of a line two photos share', () => {
    // Two photos of five items that share three. Item C sits at the bottom edge of the first
    // photo and in the middle of the second.
    const items = [
      ['ALPHA BREAD', '100001', '1.10'],
      ['BRAVO MILK', '100002', '2.20'],
      ['CHARLIE EGGS', '100003', '3.30'],
      ['DELTA RICE', '100004', '4.40'],
      ['ECHO TEA', '100005', '5.50'],
      ['FOXTROT JAM', '100006', '6.60'],
    ] as const;
    const photo = (from: number, to: number, startY: number): OcrPage => {
      const lines: OcrLine[] = [];
      let y = startY;
      for (let i = from; i <= to; i += 1) {
        const [name, num, price] = items[i] as readonly [string, string, string];
        lines.push({ text: name, confidence: 90, bbox: { x0: 40, y0: y, x1: 400, y1: y + 28 } });
        y += 44;
        lines.push({
          text: `${num}   1x   ${price}`,
          confidence: 90,
          bbox: { x0: 40, y0: y, x1: 500, y1: y + 28 },
        });
        lines.push({
          text: `${price} Z`,
          confidence: 90,
          bbox: { x0: 700, y0: y, x1: 820, y1: y + 28 },
        });
        y += 44;
      }
      return { lines, width: 900, height: y + 4 };
    };
    const top = readReceiptLayout(photo(0, 2, 20), GBP, 0);
    const below = readReceiptLayout(photo(0, 5, 20), GBP, 1);
    const merged = mergeReceiptPages([top, below], GBP);
    const c = merged.lines.find((l) => l.itemNumber === '100003');
    const inTop = top.lines.find((l) => l.itemNumber === '100003')?.place?.box as NormBox;
    const inBelow = below.lines.find((l) => l.itemNumber === '100003')?.place?.box as NormBox;
    expect(edgeDistance(inBelow)).toBeGreaterThan(edgeDistance(inTop));
    expect(c?.place?.page).toBe(1);
    expect(c?.place?.box).toEqual(inBelow);
    // Item A is at the top of both, a little farther from the edge on the shorter upper photo.
    expect(merged.lines.find((l) => l.itemNumber === '100001')?.place?.page).toBe(0);
  });

  it('places the photos in receipt order, so a shared line sits at one height', () => {
    expect(merged.placements.map((p) => p.page)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    const tops = merged.placements.map((p) => p.top);
    for (let k = 1; k < tops.length; k += 1)
      expect(tops[k] as number).toBeGreaterThan(tops[k - 1] as number);
    // The rows are printed every 44 to 48 px: a shared row must agree within half a row.
    const half = 24 / WIDTH;
    const topOf = new Map(merged.placements.map((p) => [p.page, p.top]));
    for (const n of ['576846', '624894']) {
      const at = read
        .map((p, i) => ({ line: p.lines.find((l) => l.itemNumber === n), i }))
        .filter((x) => x.line?.place != null)
        .map(
          (x) =>
            (topOf.get(x.i) as number) +
            (((x.line?.place?.box.y0 ?? 0) + (x.line?.place?.box.y1 ?? 0)) / 2) *
              (read[x.i]?.aspect as number),
        );
      expect(at.length).toBeGreaterThan(1);
      expect(Math.max(...at) - Math.min(...at)).toBeLessThan(half);
    }
  });

  it('says where the totals end: on a photo of the end, above the card slip', () => {
    const end = merged.totalsEnd;
    expect(end).not.toBeNull();
    const page = pages[end?.page ?? 0] as OcrPage;
    const pan = rowsWith(page, 'Pan:')[0];
    expect(pan).toBeDefined();
    expect(end?.y ?? 1).toBeLessThan(((pan?.bbox?.y0 ?? 0) as number) / (page.height as number));
  });

  it('gives each draft item a position, with the box of its coupon', () => {
    const built = layoutScanDraft(merged, GBP);
    expect(built.item_positions).toHaveLength(built.draft.items.length);
    expect(built.item_positions.every((p) => p !== null)).toBe(true);
    const withCoupon = built.draft.items
      .map((item, i) => ({ item, pos: built.item_positions[i] }))
      .filter((x) => x.item.coupon_minor !== undefined);
    expect(withCoupon.length).toBeGreaterThan(3);
    const boxed = withCoupon.filter((x) => x.pos?.coupon !== undefined);
    expect(boxed.length).toBeGreaterThan(0);
    for (const x of boxed) {
      // The coupon is printed under its item.
      expect((x.pos?.coupon?.y0 ?? 0) + 1e-9).toBeGreaterThanOrEqual(x.pos?.box.y0 ?? 1);
    }
  });

  it('crops the kept pictures from the first item to the totals', () => {
    const built = layoutScanDraft(merged, GBP);
    const aspects = new Map(read.map((p, i) => [i, p.aspect as number]));
    const cuts = receiptCrop({
      placements: merged.placements,
      aspects,
      positions: built.item_positions,
      totalsEnd: merged.totalsEnd,
    });
    expect(cuts).not.toBeNull();
    const last = cuts?.find((c) => c.page === merged.totalsEnd?.page);
    const page = pages[merged.totalsEnd?.page ?? 0] as OcrPage;
    const pan = rowsWith(page, 'Pan:')[0];
    expect(last?.y1 ?? 1).toBeLessThan(((pan?.bbox?.y0 ?? 0) as number) / (page.height as number));
    // The header (club name, trade number) is above the first item on photo 1.
    const first = cuts?.find((c) => c.page === 0);
    const trade = rowsWith(pages[0] as OcrPage, 'Trade')[0];
    expect(first?.y0 ?? 0).toBeGreaterThan(
      ((trade?.bbox?.y1 ?? 0) as number) / ((pages[0] as OcrPage).height as number),
    );
    // Every item box lies in the part kept of its strip.
    for (const pos of built.item_positions) {
      if (pos === null) continue;
      const cut = cuts?.find((c) => c.page === pos.page);
      expect(cut).toBeDefined();
      expect(rebaseBox(pos.box, cut as { y0: number; y1: number })).not.toBeNull();
    }
  });
});

describe('position helpers', () => {
  it('stores a box as whole ten-thousandths and reads it back', () => {
    const stored = toStoredBox({ x0: 0.1, y0: 0.25, x1: 0.95, y1: 0.31 });
    expect(stored).toEqual({ x0: 1000, y0: 2500, x1: 9500, y1: 3100 });
    expect(fromStoredBox(stored as NonNullable<typeof stored>)).toEqual({
      x0: 0.1,
      y0: 0.25,
      x1: 0.95,
      y1: 0.31,
    });
    expect(toStoredBox({ x0: 0.5, y0: 0.5, x1: 0.50001, y1: 0.6 })).toBeNull();
  });

  it('keeps the reading farther from the top or bottom edge, the first on a tie', () => {
    const at = (page: number, y0: number, y1: number) => ({
      page,
      box: { x0: 0, y0, x1: 1, y1 },
    });
    expect(betterPlace(at(0, 0.02, 0.1), at(1, 0.4, 0.5))?.page).toBe(1);
    expect(betterPlace(at(0, 0.4, 0.5), at(1, 0.85, 0.97))?.page).toBe(0);
    expect(betterPlace(at(0, 0.25, 0.5), at(1, 0.5, 0.75))?.page).toBe(0);
    expect(betterPlace(null, at(1, 0.1, 0.2))?.page).toBe(1);
  });

  it('keeps the whole receipt when no total was found', () => {
    expect(
      receiptCrop({
        placements: stackStrips([{ page: 0, aspect: 3 }]),
        aspects: new Map([[0, 3]]),
        positions: [{ page: 0, box: { x0: 0, y0: 0.2, x1: 1, y1: 0.3 } }],
        totalsEnd: null,
      }),
    ).toBeNull();
  });

  it('crops from the first item to the lowest of the totals end and the items, with a margin', () => {
    // Three strips stacked: tops 0, 2 and 4 strip widths.
    const placements = stackStrips([
      { page: 0, aspect: 2 },
      { page: 1, aspect: 2 },
      { page: 2, aspect: 1 },
    ]);
    const aspects = new Map([
      [0, 2],
      [1, 2],
      [2, 1],
    ]);
    const cuts = receiptCrop({
      placements,
      aspects,
      positions: [
        // The first item starts at 1.0 in the joined view.
        { page: 0, box: { x0: 0, y0: 0.5, x1: 1, y1: 0.6 } },
        null,
        // A coupon printed under the totals end (2.4) reaches down to 2.6.
        {
          page: 1,
          box: { x0: 0, y0: 0.1, x1: 1, y1: 0.2 },
          coupon: { x0: 0, y0: 0.25, x1: 1, y1: 0.3 },
        },
      ],
      totalsEnd: { page: 1, y: 0.2 },
    });
    const m = RECEIPT_CROP_MARGIN;
    const round = (n: number) => Math.round(n * 1e9) / 1e9;
    // Strip 2 holds none of the kept part and is left out.
    expect(cuts?.map((c) => [c.page, round(c.y0), round(c.y1)])).toEqual([
      [0, round((1 - m) / 2), 1],
      [1, 0, round((2.6 + m - 2) / 2)],
    ]);
  });

  it('never cuts an item off, even under a total read too high', () => {
    const cuts = receiptCrop({
      placements: stackStrips([{ page: 0, aspect: 2 }]),
      aspects: new Map([[0, 2]]),
      positions: [{ page: 0, box: { x0: 0, y0: 0.5, x1: 1, y1: 0.7 } }],
      totalsEnd: { page: 0, y: 0.4 },
    });
    expect(cuts?.[0]?.y1 ?? 0).toBeGreaterThan(0.7);
  });

  it('gives the plain parser positions from the OCR boxes', () => {
    const page: OcrPage = {
      width: 1000,
      height: 500,
      lines: [
        { text: 'MILK', bbox: { x0: 50, y0: 100, x1: 200, y1: 130 } },
        { text: '1.20', bbox: { x0: 800, y0: 100, x1: 900, y1: 130 } },
        { text: 'BREAD', bbox: { x0: 50, y0: 150, x1: 220, y1: 180 } },
        { text: '2.40', bbox: { x0: 800, y0: 150, x1: 900, y1: 180 } },
        { text: 'TOTAL', bbox: { x0: 50, y0: 220, x1: 200, y1: 250 } },
        { text: '3.60', bbox: { x0: 800, y0: 220, x1: 900, y1: 250 } },
      ],
    };
    const result = parseReceiptText(page, GBP);
    expect(result.draft.items.map((i) => i.name)).toEqual(['MILK', 'BREAD']);
    expect(result.item_positions[0]).toEqual({
      page: 0,
      box: { x0: 0.05, y0: 0.2, x1: 0.9, y1: 0.26 },
    });
    expect(result.item_positions[1]?.box.y0).toBeCloseTo(0.3, 9);
  });
});
