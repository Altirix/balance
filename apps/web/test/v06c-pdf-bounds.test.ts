// @vitest-environment node
import { fileURLToPath } from 'node:url';
import { gapStrips, PDF_PAGE_MAX_CELLS } from '@balance/receipt-reader';
import { readPdfFile } from '@balance/schema';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it, vi } from 'vitest';
import { pdfPagePicture, type OpenPdf } from '../src/features/attachments/pdf-view';
import { PDF_MAX_PAGE_TEXT_ITEMS, PDF_MAX_STRIPS } from '../src/features/scan/pdf/constants';
import { openPdfjs, type PdfjsLibrary, type PdfjsSetup } from '../src/features/scan/pdf/open';
import { PdfReadError, readPdf } from '../src/features/scan/pdf/read';
import { imageBombPdf, manyLinesPdf, sizedPagePdf, tallPagePdf } from './v06c-pdf-fixtures';

/*
 * The bounded PDF open (review IP-1 to IP-3) with the real pdf.js, its Node build of the same
 * version: there pdf.js runs in the test's own thread, so the worker ends are checked through
 * `endWorker` and calls that never answer. The PDFs are made in `v06c-pdf-fixtures.ts`.
 */

vi.mock('@balance/receipt-reader', async (importOriginal) => {
  const real = await importOriginal<typeof import('@balance/receipt-reader')>();
  return { ...real, gapStrips: vi.fn(real.gapStrips) };
});

const ASSETS = fileURLToPath(new URL('../node_modules/pdfjs-dist/', import.meta.url));

const png = () => Promise.resolve(new Blob(['png'], { type: 'image/png' }));

function setup(extra: Partial<PdfjsSetup> = {}): PdfjsSetup {
  return { pdfjs, assets: ASSETS, render: png, ...extra };
}

const nodeOpen =
  (extra: Partial<PdfjsSetup> = {}): OpenPdf =>
  (bytes) =>
    openPdfjs(setup(extra), bytes);

const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

describe('the crafted PDFs', () => {
  it('pass the stored-PDF check of the server', () => {
    for (const bytes of [imageBombPdf(10), manyLinesPdf(10), tallPagePdf(10), sizedPagePdf(9, 9)]) {
      expect(readPdfFile(bytes)).toMatchObject({ header: true, ended: true, active: [] });
    }
  });
});

describe('bounded PDF open (IP-1)', () => {
  it('does not decode a picture of more pixels than the cap', async () => {
    const doc = await openPdfjs(setup(), imageBombPdf(6_000));
    try {
      const page = await doc.page(0);
      expect(page.facts.pictures).toEqual([]);
      expect(await doc.picture(0)).toBeNull();
    } finally {
      await doc.close();
    }
  });

  it('still decodes a picture of a real size', async () => {
    const doc = await openPdfjs(setup(), imageBombPdf(100));
    try {
      expect((await doc.page(0)).facts.pictures).toHaveLength(1);
      expect(await doc.picture(0)).toMatchObject({ width: 100, height: 100 });
    } finally {
      await doc.close();
    }
  });

  it('makes no canvas larger than the cap', async () => {
    const render = vi.fn(png);
    const doc = await openPdfjs(setup({ render }), sizedPagePdf(10_000, 10_000));
    try {
      const view = { scale: 1, rotation: 0, top: 0, height: 10_000 };
      await expect(doc.render(0, view)).rejects.toBeInstanceOf(PdfReadError);
      expect(render).not.toHaveBeenCalled();
      await doc.render(0, { ...view, height: 400 });
      expect(render).toHaveBeenCalledTimes(1);
    } finally {
      await doc.close();
    }
  });

  it('ends the worker and fails as damaged when a call runs over its time', async () => {
    const endWorker = vi.fn();
    const doc = await openPdfjs(
      setup({ endWorker, stepMs: 50, render: never }),
      sizedPagePdf(200, 200),
    );
    const view = { scale: 1, rotation: 0, top: 0, height: 200 };
    await expect(doc.render(0, view)).rejects.toEqual(new PdfReadError('damaged'));
    expect(endWorker).toHaveBeenCalledTimes(1);
    // The document is stopped: nothing else reaches pdf.js, and closing it is a no-op.
    await expect(doc.page(0)).rejects.toBeInstanceOf(PdfReadError);
    await doc.close();
    expect(endWorker).toHaveBeenCalledTimes(1);
  });

  it('ends the worker at once on an abort', async () => {
    const endWorker = vi.fn();
    const abort = new AbortController();
    const doc = await openPdfjs(
      setup({ endWorker, render: never }),
      sizedPagePdf(200, 200),
      abort.signal,
    );
    const drawing = doc.render(0, { scale: 1, rotation: 0, top: 0, height: 200 });
    abort.abort();
    await expect(drawing).rejects.toBeInstanceOf(PdfReadError);
    expect(endWorker).toHaveBeenCalledTimes(1);
  });

  it('ends the worker when the file never opens', async () => {
    const endWorker = vi.fn();
    const destroy = vi.fn(() => Promise.resolve());
    const stuck: PdfjsLibrary = {
      getDocument: () => ({ promise: never(), destroy }),
      OPS: pdfjs.OPS,
    };
    await expect(
      openPdfjs(setup({ pdfjs: stuck, endWorker, stepMs: 50 }), sizedPagePdf(9, 9)),
    ).rejects.toEqual(new PdfReadError('damaged'));
    expect(endWorker).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalled();
  });

  it('reads at most the text item cap of a page', async () => {
    const doc = await openPdfjs(setup(), manyLinesPdf(PDF_MAX_PAGE_TEXT_ITEMS + 500));
    try {
      expect((await doc.page(0)).items).toHaveLength(PDF_MAX_PAGE_TEXT_ITEMS);
    } finally {
      await doc.close();
    }
  });

  it('ends the worker of a document that is closed', async () => {
    const endWorker = vi.fn();
    const doc = await openPdfjs(setup({ endWorker }), sizedPagePdf(200, 200));
    expect((await doc.page(0)).items.map((i) => i.str)).toEqual(['Gas']);
    expect(endWorker).not.toHaveBeenCalled();
    await doc.close();
    expect(endWorker).toHaveBeenCalledTimes(1);
  });
});

describe('a PDF attachment of 40,000 text lines (IP-2)', () => {
  it('is drawn with at most the capped lines, quickly', async () => {
    const bytes = manyLinesPdf(40_000);
    expect(bytes.length).toBeLessThan(10_000);
    const start = performance.now();
    const page = await pdfPagePicture('many-lines', new Blob([bytes.slice()]), 0, nodeOpen());
    expect(page.lines.length).toBeGreaterThan(0);
    expect(page.lines.length).toBeLessThanOrEqual(PDF_PAGE_MAX_CELLS);
    expect(performance.now() - start).toBeLessThan(5_000);
  });
});

describe('a scanned PDF page millions of points tall (IP-3)', () => {
  it('is planned only as far down as strips are drawn', async () => {
    vi.mocked(gapStrips).mockClear();
    const render = vi.fn(png);
    const out = await readPdf(
      {
        file: new Blob([tallPagePdf(1_000_000).slice()]),
        currency: 'GBP',
        signal: new AbortController().signal,
      },
      { open: (bytes) => openPdfjs(setup({ render }), bytes), encode: png },
    );
    expect(out.kind).toBe('ok');
    const planned = vi
      .mocked(gapStrips)
      .mock.results.map((r) => (r.type === 'return' ? r.value.length : 0));
    expect(planned).toEqual([PDF_MAX_STRIPS]);
    expect(render).toHaveBeenCalledTimes(PDF_MAX_STRIPS);
  });
});
