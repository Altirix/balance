/* The device reader's pure parts (D33): detector post-processing, strips, CTC, rows. */
import { describe, expect, it } from 'vitest';
import {
  EN_CHARSET,
  OcrReadStopped,
  axisBox,
  charsetOf,
  ctcDecode,
  cutStrip,
  dbBoxes,
  detectorSize,
  detectorTensor,
  groupRows,
  minAreaRect,
  readOcrBoxes,
  readReceiptLayout,
  scaleBox,
  spaceByGaps,
  toOcrPage,
  unclipBox,
  type OcrModelSession,
  type OcrModelTensor,
  type ReadBox,
  type RotatedBox,
} from '../src/index';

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
    expect(unclipBox(flat(0, 0, 10, 10), 2).width).toBeCloseTo(20);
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

describe('detectorTensor', () => {
  /** The detector value of byte `v` in plane q (B, G, R): ImageNet mean and deviation. */
  const norm = (v: number, q: number) =>
    (v / 255 - [0.406, 0.456, 0.485][q]!) / [0.225, 0.224, 0.229][q]!;

  it('writes B, G, R planes from an RGB picture', () => {
    // One pixel: red 200, green 100, blue 50.
    const pic = { width: 1, height: 1, channels: 3 as const, data: new Uint8Array([200, 100, 50]) };
    const out = detectorTensor(pic, 1, 1);
    expect([...out].map((v) => v.toFixed(5))).toEqual(
      [norm(50, 0), norm(100, 1), norm(200, 2)].map((v) => v.toFixed(5)),
    );
  });

  it('fills all three planes from a grey picture', () => {
    const pic = { width: 1, height: 1, channels: 1 as const, data: new Uint8Array([120]) };
    const out = detectorTensor(pic, 1, 1);
    expect([...out].map((v) => v.toFixed(5))).toEqual(
      [0, 1, 2].map((q) => norm(120, q).toFixed(5)),
    );
  });

  it('averages the area of each tensor pixel when it shrinks the picture', () => {
    // 4 by 2 grey: the left half 0 and 100, the right half 200 and 255.
    const pic = {
      width: 4,
      height: 2,
      channels: 1 as const,
      data: new Uint8Array([0, 100, 200, 255, 0, 100, 200, 255]),
    };
    const out = detectorTensor(pic, 2, 1);
    expect(out[0]).toBeCloseTo(norm(50, 0));
    expect(out[1]).toBeCloseTo(norm(227.5, 0));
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

  it('is as sure of a row as of its name and amounts, not of a blurred quantity mark', () => {
    const row = (quantity: number, amount: number): ReadBox[] => [
      seg('539496', flat(20, 140, 120, 30)),
      seg('1x', flat(220, 140, 50, 30), quantity),
      seg('8.99', flat(400, 140, 80, 30), amount),
    ];
    expect(toOcrPage(row(0.13, 0.95)).lines[0]?.confidence).toBeCloseTo(95);
    expect(toOcrPage(row(0.95, 0.3)).lines[0]?.confidence).toBeCloseTo(30);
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

describe('readOcrBoxes', () => {
  // A fake detector that marks one text region, and a fake recogniser that reads "A1" in each
  // strip. Both count their runs and the disposed outputs.
  function fakes() {
    const disposed: string[] = [];
    const out = (name: string, dims: number[], data: Float32Array): OcrModelTensor => ({
      dims,
      data,
      dispose: () => disposed.push(name),
    });
    const detector: OcrModelSession = {
      inputNames: ['x'],
      outputNames: ['map'],
      run: (feeds) => {
        const input = feeds.x as { dims: number[] };
        const [, , h, w] = input.dims as [number, number, number, number];
        const map = new Float32Array(w * h);
        for (let y = 10; y < 20; y += 1) for (let x = 8; x < 56; x += 1) map[y * w + x] = 0.9;
        return Promise.resolve({ map: out('det', [1, 1, h, w], map) });
      },
    };
    const recogniser: OcrModelSession = {
      inputNames: ['x'],
      outputNames: ['probs'],
      run: (feeds) => {
        const input = feeds.x as { dims: number[] };
        const n = input.dims[0] as number;
        const steps = 4;
        const classes = EN_CHARSET.length + 1;
        const probs = new Float32Array(n * steps * classes);
        // Steps: 'A' (class 18), blank, '1' (class 2), blank.
        for (let k = 0; k < n; k += 1) {
          probs[k * steps * classes + 18] = 0.9;
          probs[k * steps * classes + classes] = 0.9;
          probs[k * steps * classes + 2 * classes + 2] = 0.8;
          probs[k * steps * classes + 3 * classes] = 0.9;
        }
        return Promise.resolve({ probs: out('rec', [n, steps, classes], probs) });
      },
    };
    const tensor = (data: Float32Array, dims: readonly number[]) => ({ data, dims });
    return { detector, recogniser, tensor, disposed };
  }
  const pic = { width: 64, height: 32, channels: 1 as const, data: new Uint8Array(64 * 32) };

  it('detects, reads each box, and lets every output go', async () => {
    const models = fakes();
    const shares: number[] = [];
    let found = -1;
    const boxes = await readOcrBoxes(
      models,
      pic,
      { detLimit: 64 },
      { onProgress: (s) => shares.push(s), onDetected: (n) => (found = n) },
    );
    expect(found).toBe(1);
    expect(boxes).toHaveLength(1);
    expect(boxes[0]?.text).toBe('A1');
    expect(boxes[0]?.confidence).toBeCloseTo(0.85);
    expect(models.disposed).toEqual(['det', 'rec']);
    expect(shares[0]).toBe(0);
    expect(shares[shares.length - 1]).toBe(1);
    expect(toOcrPage(boxes).lines[0]?.text).toBe('A1');
  });

  it('stops between runs when asked', async () => {
    const models = fakes();
    let runs = 0;
    await expect(
      readOcrBoxes(models, pic, { detLimit: 64 }, { stopped: () => (runs += 1) > 1 }),
    ).rejects.toBeInstanceOf(OcrReadStopped);
    expect(models.disposed).toEqual(['det']);
  });

  it('takes the class list from a function of the class count', async () => {
    const models = fakes();
    let asked = 0;
    const boxes = await readOcrBoxes(
      {
        ...models,
        charset: (classes) => {
          asked = classes;
          return EN_CHARSET.map((c) => c.toLowerCase());
        },
      },
      pic,
      { detLimit: 64 },
    );
    expect(asked).toBe(EN_CHARSET.length + 1);
    expect(boxes[0]?.text).toBe('a1');
  });
});
