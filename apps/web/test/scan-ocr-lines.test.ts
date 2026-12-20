import { describe, expect, it } from 'vitest';
import type { OcrPage } from '@balance/receipt-reader';
import { SCAN_OCR_MAX_LINES } from '@balance/schema';
import { ocrOfPhotos, placesOfLines } from '../src/features/scan/stitch/draft';

const page = (texts: string[], width = 100, height = 100): OcrPage => ({
  width,
  height,
  lines: texts.map((text, i) => ({
    text,
    confidence: 90,
    bbox: { x0: 10, y0: i * 10, x1: 90, y1: i * 10 + 8 },
  })),
});

describe('the OCR lines of a device reading', () => {
  it('numbers the lines of the photos in order, with the box of each on its photo', () => {
    const ocr = ocrOfPhotos([
      { photo: 0, ocr: page(['MILK 1.20', '  ']) },
      { photo: 2, ocr: page(['BREAD 2.00'], 200, 50) },
    ]);
    expect(ocr?.lines).toEqual(['MILK 1.20', 'BREAD 2.00']);
    expect(ocr?.places).toEqual([
      { photo: 0, box: { x0: 0.1, y0: 0, x1: 0.9, y1: 0.08 } },
      { photo: 2, box: { x0: 0.05, y0: 0, x1: 0.45, y1: 0.16 } },
    ]);
  });

  it('keeps a line with no box, with no place', () => {
    const ocr = ocrOfPhotos([{ photo: 0, ocr: { lines: [{ text: 'TOTAL 3.00' }] } }]);
    expect(ocr).toEqual({ lines: ['TOTAL 3.00'], places: [null] });
  });

  it('stops at the caps of the upload, and gives nothing for no text', () => {
    const many = Array.from({ length: SCAN_OCR_MAX_LINES + 5 }, (_v, i) => `LINE ${i}`);
    expect(ocrOfPhotos([{ photo: 0, ocr: page(many) }])?.lines).toHaveLength(SCAN_OCR_MAX_LINES);
    const long = Array.from({ length: 400 }, () => 'x'.repeat(250));
    const cut = ocrOfPhotos([{ photo: 0, ocr: page(long) }]);
    expect(JSON.stringify(cut?.lines).length).toBeLessThanOrEqual(64_000);
    expect(ocrOfPhotos([{ photo: 0, ocr: page([' ']) }])).toBeNull();
  });

  it('places a server item on the boxes of the lines it names, on the first photo among them', () => {
    const ocr = ocrOfPhotos([
      { photo: 0, ocr: page(['MILK', '1.20']) },
      { photo: 1, ocr: page(['BREAD 2.00']) },
    ]);
    if (ocr === null) throw new Error('expected lines');
    expect(placesOfLines([[0, 1], [2], [1, 2], [], [99]], ocr)).toEqual([
      { page: 0, box: { x0: 0.1, y0: 0, x1: 0.9, y1: 0.18 } },
      { page: 1, box: { x0: 0.1, y0: 0, x1: 0.9, y1: 0.08 } },
      { page: 0, box: { x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.18 } },
      null,
      null,
    ]);
  });
});
