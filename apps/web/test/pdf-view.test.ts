import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PDF_SHEET_SIZE,
  PDF_ZOOM_SIZE,
  PDF_VIEW_MAX_PIXELS,
  PDF_VIEW_WIDTH,
  forgetPdfPages,
  pdfPagePicture,
  type OpenPdf,
} from '../src/features/attachments/pdf-view';
import type { PdfDocument, PdfPageData } from '../src/features/scan/pdf/read';

afterEach(() => forgetPdfPages());

/** A stand-in for pdf.js: pages of the given sizes in points, drawn as a note of what was asked. */
function fakePdf(sizes: readonly { width: number; height: number }[]) {
  const drawn: { index: number; width: number; height: number }[] = [];
  let closed = 0;
  const doc: PdfDocument = {
    pageCount: sizes.length,
    page: async (index) => {
      const size = sizes[index]!;
      return {
        rotate: 0,
        items: [],
        viewport: (scale: number) => ({
          transform: [scale, 0, 0, scale, 0, 0],
          width: size.width * scale,
          height: size.height * scale,
        }),
      } as unknown as PdfPageData;
    },
    render: async (index, view) => {
      const width = sizes[index]!.width * view.scale;
      drawn.push({ index, width, height: view.height });
      return new Blob([`page ${index + 1}`], { type: 'image/png' });
    },
    picture: async () => null,
    close: async () => {
      closed += 1;
    },
  };
  const open = vi.fn<OpenPdf>(async () => doc);
  return { open, drawn, closed: () => closed };
}

const file = new Blob(['%PDF-1.4 made-up']);
const A4 = { width: 595, height: 842 };

describe('pages of a PDF attachment', () => {
  it('draws the page asked for, whole and at the view width, and lets the file go', async () => {
    const pdf = fakePdf([A4, A4, A4]);
    const result = await pdfPagePicture('bill', file, 1, pdf.open);
    expect(result.pages).toBe(3);
    expect(await result.picture.text()).toBe('page 2');
    const [page] = pdf.drawn;
    expect(page?.index).toBe(1);
    expect(page?.width).toBeCloseTo(PDF_VIEW_WIDTH);
    expect(page?.height).toBeCloseTo((PDF_VIEW_WIDTH * A4.height) / A4.width);
    expect(pdf.closed()).toBe(1);
  });

  it("draws a sharper page for the full-screen view, apart from the sheet's, with its size", async () => {
    const pdf = fakePdf([A4]);
    const sheet = await pdfPagePicture('bill', file, 0, pdf.open, PDF_SHEET_SIZE);
    const zoom = await pdfPagePicture('bill', file, 0, pdf.open, PDF_ZOOM_SIZE);
    expect(pdf.open).toHaveBeenCalledTimes(2);
    expect(zoom.width).toBeGreaterThan(sheet.width);
    expect(sheet.width).toBe(PDF_VIEW_WIDTH);
    expect(zoom.height).toBe(Math.round((zoom.width * A4.height) / A4.width));
    expect(zoom.width * zoom.height).toBeLessThanOrEqual(PDF_ZOOM_SIZE.maxPixels * 1.0001);
  });

  it('keeps a very tall page within the pixel limit', async () => {
    const pdf = fakePdf([{ width: 200, height: 20_000 }]);
    await pdfPagePicture('receipt', file, 0, pdf.open);
    const [page] = pdf.drawn;
    expect(page!.width * page!.height).toBeLessThanOrEqual(PDF_VIEW_MAX_PIXELS * 1.0001);
  });

  it('gives the last page for a page past the end', async () => {
    const pdf = fakePdf([A4, A4]);
    const result = await pdfPagePicture('bill', file, 5, pdf.open);
    expect(await result.picture.text()).toBe('page 2');
  });

  it('draws a page once for the tile and the sheet, and again after a failure', async () => {
    const pdf = fakePdf([A4]);
    await pdfPagePicture('bill', file, 0, pdf.open);
    await pdfPagePicture('bill', file, 0, pdf.open);
    expect(pdf.open).toHaveBeenCalledTimes(1);

    const broken = vi.fn<OpenPdf>(async () => {
      throw new Error('damaged');
    });
    await expect(pdfPagePicture('other', file, 0, broken)).rejects.toThrow('damaged');
    await expect(pdfPagePicture('other', file, 0, broken)).rejects.toThrow('damaged');
    expect(broken).toHaveBeenCalledTimes(2);
  });
});
