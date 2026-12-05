import { readReceiptLayout } from '@balance/core';
import { describe, expect, it } from 'vitest';
import {
  EN_CHARSET,
  axisBox,
  charsetOf,
  ctcDecode,
  cutStrip,
  dbBoxes,
  detectorSize,
  groupRows,
  minAreaRect,
  scaleBox,
  spaceByGaps,
  toOcrPage,
  unclip,
  type ReadBox,
  type RotatedBox,
} from '../src/ocr-boxes';
import { moneyFixes, rawQuality } from '../src/bakeoff-score';
import type { TruthLine } from '../src/receipt-truth';

/** A flat box at (x, y) of the given size. */
function flat(x: number, y: number, w: number, h: number, angle = 0): RotatedBox {
  return { cx: x + w / 2, cy: y + h / 2, width: w, height: h, angle };
}

function seg(text: string, box: RotatedBox, confidence = 0.95): ReadBox {
  return { text, box, confidence };
}

describe('minAreaRect', () => {
  it('fits a flat rectangle', () => {
    const r = minAreaRect([
      { x: 10, y: 20 },
      { x: 50, y: 20 },
      { x: 50, y: 30 },
      { x: 10, y: 30 },
      { x: 30, y: 25 },
    ]);
    expect(r.cx).toBeCloseTo(30);
    expect(r.cy).toBeCloseTo(25);
    expect(r.width).toBeCloseTo(40);
    expect(r.height).toBeCloseTo(10);
    expect(r.angle).toBeCloseTo(0);
  });

  it('keeps the width axis near the horizontal for a sloped rectangle', () => {
    const a = (10 * Math.PI) / 180;
    const pts = [
      [-20, -5],
      [20, -5],
      [20, 5],
      [-20, 5],
    ].map(([u, v]) => ({
      x: 100 + (u as number) * Math.cos(a) - (v as number) * Math.sin(a),
      y: 50 + (u as number) * Math.sin(a) + (v as number) * Math.cos(a),
    }));
    const r = minAreaRect(pts);
    expect(r.width).toBeCloseTo(40);
    expect(r.height).toBeCloseTo(10);
    expect(r.angle).toBeCloseTo(a);
  });
});

describe('dbBoxes', () => {
  it('finds two text regions, grown by the unclip rule, top to bottom', () => {
    const w = 60;
    const h = 30;
    const prob = new Float32Array(w * h);
    const fill = (x0: number, y0: number, x1: number, y1: number): void => {
      for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) prob[y * w + x] = 0.9;
    };
    fill(30, 20, 50, 24); // lower
    fill(5, 5, 25, 9); // upper
    prob[0] = 0.9; // a one pixel speck: too small
    const boxes = dbBoxes(prob, w, h);
    expect(boxes).toHaveLength(2);
    const upper = boxes[0] as RotatedBox;
    const lower = boxes[1] as RotatedBox;
    expect(upper.cx).toBeCloseTo(15);
    expect(upper.cy).toBeCloseTo(7);
    // 20 by 4 grown by 20 * 4 * 1.5 / 48 = 2.5 on each side.
    expect(upper.width).toBeCloseTo(25);
    expect(upper.height).toBeCloseTo(9);
    expect(lower.cx).toBeCloseTo(40);
  });

  it('drops a region whose mean probability is low', () => {
    const prob = new Float32Array(40 * 10).fill(0);
    for (let x = 5; x < 30; x += 1) for (let y = 2; y < 7; y += 1) prob[y * 40 + x] = 0.4;
    expect(dbBoxes(prob, 40, 10)).toEqual([]);
  });
});

describe('box helpers', () => {
  it('grows, scales, and bounds a box', () => {
    expect(unclip(flat(0, 0, 10, 10), 2).width).toBeCloseTo(20);
    const s = scaleBox(flat(10, 10, 20, 10), 2, 3);
    expect(s.width).toBeCloseTo(40);
    expect(s.height).toBeCloseTo(30);
    expect(axisBox(flat(10, 10, 20, 10))).toEqual({ x0: 10, y0: 10, x1: 30, y1: 20 });
  });

  it('sizes the detector input in multiples of 32 within the limit', () => {
    expect(detectorSize(932, 2058, 1600)).toEqual({ w: 736, h: 1600 });
    expect(detectorSize(100, 50, 1600)).toEqual({ w: 96, h: 64 });
  });

  it('cuts a strip of a uniform grey picture to one value', () => {
    const pic = {
      width: 20,
      height: 10,
      channels: 1 as const,
      data: new Uint8Array(200).fill(255),
    };
    const out = new Float32Array(3 * 4 * 16);
    const w = cutStrip(pic, flat(2, 2, 16, 4), 4, 16, out, 0, 16);
    expect(w).toBe(16);
    expect(out[0]).toBeCloseTo(1);
    expect(out[2 * 4 * 16 + 3 * 16 + 15]).toBeCloseTo(1);
  });
});

describe('ctcDecode', () => {
  it('drops blanks and repeats, and places each character', () => {
    const charset = ['a', 'b'];
    // Steps: a a blank a b b
    const steps = [1, 1, 0, 1, 2, 2];
    const probs = steps.flatMap((c) => [0, 1, 2].map((k) => (k === c ? 0.9 : 0.05)));
    const out = ctcDecode(probs, steps.length, 3, charset);
    expect(out.text).toBe('aab');
    expect(out.confidence).toBeCloseTo(0.9);
    expect(out.positions).toEqual([0.5 / 6, 3.5 / 6, 4.5 / 6]);
  });

  it('reads the English class list in the PaddleOCR order', () => {
    expect(EN_CHARSET).toHaveLength(96);
    expect(EN_CHARSET[0]).toBe('0');
    expect(EN_CHARSET[17]).toBe('A');
    expect(EN_CHARSET[94]).toBe(' ');
    expect(EN_CHARSET[95]).toBe(' ');
  });

  it('builds a class list from a dictionary file', () => {
    expect(charsetOf('a\nb\n', 4)).toEqual(['a', 'b', ' ']);
    expect(charsetOf('a\n\nb\n ', 4)).toEqual(['a', 'b', ' ']);
  });
});

describe('spaceByGaps', () => {
  it('puts back a space where two characters are far apart', () => {
    const text = 'VATAmount';
    const positions = [0, 1, 2, 4, 5, 6, 7, 8, 9].map((p) => p / 10);
    expect(spaceByGaps({ text, confidence: 1, positions })).toBe('VAT Amount');
  });

  it('keeps text with a steady pitch', () => {
    const positions = [0.1, 0.2, 0.3, 0.4];
    expect(spaceByGaps({ text: '8.99', confidence: 1, positions })).toBe('8.99');
  });
});

describe('the adapter to the layout reader', () => {
  // A receipt row read as four segments, on a slope of 3 degrees, and its name row above.
  const slope = (3 * Math.PI) / 180;
  const at = (x: number, y: number, w: number, text: string): ReadBox =>
    seg(text, { ...flat(x, y + Math.tan(slope) * x, w, 30), angle: slope });
  const boxes: ReadBox[] = [
    at(20, 100, 260, 'PITD MEDJOOL DATE'),
    at(20, 140, 120, '539496'),
    at(220, 140, 50, '1x'),
    at(400, 140, 80, '8.99'),
    at(700, 140, 110, '8.99 Z'),
  ];

  it('joins the segments of a sloped row', () => {
    const rows = groupRows(boxes);
    expect(rows.map((r) => r.map((b) => b.text).join(' '))).toEqual([
      'PITD MEDJOOL DATE',
      '539496 1x 8.99 8.99 Z',
    ]);
  });

  it('gives one OCR line per row, or per segment', () => {
    const page = toOcrPage(boxes, 'rows');
    expect(page.lines.map((l) => l.text)).toEqual(['PITD MEDJOOL DATE', '539496 1x 8.99 8.99 Z']);
    expect(page.lines[1]?.confidence).toBeCloseTo(95);
    expect(toOcrPage(boxes, 'segments').lines).toHaveLength(5);
  });

  it('reads as an item line with the layout reader of core', () => {
    const layout = readReceiptLayout(toOcrPage(boxes, 'rows'), { currency: 'GBP', locale: 'en' });
    expect(layout.lines).toHaveLength(1);
    expect(layout.lines[0]).toMatchObject({
      name: 'PITD MEDJOOL DATE',
      itemNumber: '539496',
      lineMinor: 899,
      taxCode: 'Z',
    });
  });
});

describe('bake-off scores', () => {
  const truth: TruthLine[] = [
    {
      name: 'KS BUTTER',
      itemNumber: '1111',
      quantity: 1,
      unitMinor: 500,
      lineMinor: 500,
      taxCode: 'Z',
    },
    {
      name: '',
      itemNumber: '2222',
      quantity: 1,
      unitMinor: 100,
      lineMinor: -100,
      taxCode: 'Z',
      discountOf: 0,
    },
  ];

  it('finds truth amounts, numbers, and names in the engine text', () => {
    const q = rawQuality(
      [
        {
          lines: [{ text: 'KS BUTTER' }, { text: '1111 1x 5.00 5.00 Z' }, { text: '2222 1.00-Z' }],
        },
      ],
      truth,
    );
    expect(q).toMatchObject({ amounts: 2, numbers: 2, names: 1, namesExpected: 1, rows: 3 });
    expect(rawQuality([{ lines: [{ text: '15.00 11111' }] }], truth).amounts).toBe(0);
  });

  it('counts the edits that change money', () => {
    const line = (lineMinor: number, discountOf: number | null) => ({
      name: 'X',
      itemNumber: null,
      quantity: 1,
      unitMinor: null,
      lineMinor,
      altLineMinor: null,
      taxCode: 'Z',
      discountOf,
      confidence: null,
      sourceLines: [0],
      page: 0,
      doubtful: false,
    });
    const fixes = moneyFixes(
      [line(510, null), line(-100, null), line(300, null)],
      truth,
      [0, 1, -1],
    );
    expect(fixes).toEqual({
      missing: 0,
      wrongAmount: 1,
      extra: 1,
      unlinkedCoupons: 1,
      total: 3,
      wrongCode: 0,
    });
  });
});
