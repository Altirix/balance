// @vitest-environment node
import { readFileSync } from 'node:fs';
import { viewportMatrix, type PdfPagePicture, type PdfTextItem } from '@balance/receipt-reader';
import { describe, expect, it } from 'vitest';
import { pdfFileLeftOut, pdfSourceFiles } from '../pdf-assets';
import { pwaOptions } from '../pwa.config';
import { paintedPictures } from '../src/features/scan/pdf/open';
import {
  PDF_ASSET_BASE,
  PDF_MAX_BYTES,
  PDF_MAX_PAGES,
  PDF_VERSION,
} from '../src/features/scan/pdf/constants';
import {
  cropOnWhite,
  PdfReadError,
  readPdf,
  stripPage,
  tallPictureStrips,
  type PdfDeps,
  type PdfDocument,
  type PdfPageData,
} from '../src/features/scan/pdf/read';
import { isPdfFile, planPicked } from '../src/features/scan/pdf/run';
import { assembleStitch } from '../src/features/scan/stitch/draft';
import type { PhotoRead } from '../src/features/scan/stitch/photos';

/*
 * PDF receipts and long screenshots (02 Architecture 13.6) with a stand-in for pdf.js: pages
 * made of positioned text items as a PDF's text layer gives them. Every shop, item and number is
 * invented. The real pdf.js is exercised by the end-to-end spec 21 on generated PDFs.
 */

const A4 = { width: 595, height: 842 };
/** Advance of one character in font heights (a monospace font). */
const PITCH = 0.6;

/** One printed line: cells at x positions (points), on a baseline `y` from the top. */
function row(
  y: number,
  cells: readonly (readonly [number, string])[],
  size = 9,
  height = A4.height,
): PdfTextItem[] {
  return cells.map(([x, str]) => ({
    str,
    transform: [size, 0, 0, size, x, height - y] as const,
    width: str.length * size * PITCH,
    height: size,
  }));
}

/** A till receipt in two columns: name at the left, price at the right. */
function till(
  lines: readonly (readonly [string, string])[],
  top = 60,
  step = 14,
  height = A4.height,
): PdfTextItem[] {
  return lines.flatMap(([name, price], i) =>
    row(
      top + i * step,
      price === ''
        ? [[60, name]]
        : [
            [60, name],
            [300, price],
          ],
      9,
      height,
    ),
  );
}

interface FakePage {
  items: PdfTextItem[];
  width?: number;
  height?: number;
  pictures?: PdfPagePicture[];
  rotate?: number;
}

const png = () => new Blob(['png'], { type: 'image/png' });

/** A PdfDocument over fake pages; `renders` records each strip drawn. */
function fakeDoc(
  pages: readonly FakePage[],
  picture: { rgba: Uint8ClampedArray; width: number; height: number } | null = null,
) {
  const renders: { index: number; top: number; height: number; scale: number }[] = [];
  let closed = false;
  const doc: PdfDocument = {
    pageCount: pages.length,
    page: (index: number): Promise<PdfPageData> => {
      const p = pages[index] as FakePage;
      const width = p.width ?? A4.width;
      const height = p.height ?? A4.height;
      const chars = p.items.reduce((n, i) => n + i.str.replace(/\s/g, '').length, 0);
      return Promise.resolve({
        facts: { chars, width, height, pictures: p.pictures ?? [] },
        items: p.items,
        rotate: p.rotate ?? 0,
        viewport: (scale, rotation) => viewportMatrix([0, 0, width, height], scale, rotation),
      });
    },
    render: (index, view) => {
      renders.push({ index, top: view.top, height: view.height, scale: view.scale });
      return Promise.resolve(png());
    },
    picture: () => Promise.resolve(picture),
    close: () => {
      closed = true;
      return Promise.resolve();
    },
  };
  return { doc, renders, closed: () => closed };
}

const depsOf = (doc: PdfDocument | Error): PdfDeps => ({
  open: () => (doc instanceof Error ? Promise.reject(doc) : Promise.resolve(doc)),
  encode: () => Promise.resolve(png()),
});

const pdfFile = (bytes = 10) =>
  new File([new Uint8Array(bytes)], 'receipt.pdf', { type: 'application/pdf' });

async function readFake(pages: readonly FakePage[], picture: Parameters<typeof fakeDoc>[1] = null) {
  const fake = fakeDoc(pages, picture);
  const out = await readPdf(
    { file: pdfFile(), currency: 'GBP', signal: new AbortController().signal },
    depsOf(fake.doc),
  );
  return { out, ...fake };
}

const NARROW = [
  ['CORNER GROCER', ''],
  ['Oat milk', '1.45'],
  ['Rye bread', '2.10'],
  ['Apples 1kg', '2.30'],
  ['TOTAL', '5.85'],
] as const;

function readsOf(out: Awaited<ReturnType<typeof readPdf>>): { read: PhotoRead | null }[] {
  if (out.kind !== 'ok') throw new Error(out.kind);
  return out.pieces.map((p) => ({ read: p.read }));
}

describe('readPdf: a PDF to parts', () => {
  it('reads a till-style page from its text layer, with no OCR, and renders it for the viewer', async () => {
    const { out, renders, closed } = await readFake([{ items: till(NARROW) }]);
    expect(out.kind).toBe('ok');
    if (out.kind !== 'ok') return;
    expect(out.review).toEqual({ kind: 'pdf', pages: 1, pictured: [], image: false });
    expect(out.pieces).toHaveLength(1);
    const [piece] = out.pieces;
    expect(piece?.read?.kind).toBe('ok');
    expect(piece?.prepared?.engine).toBe('pdf-text');
    expect(piece?.prepared?.steps).toEqual(['pdf_rendered']);
    expect(piece?.file.type).toBe('image/png');
    expect(renders).toHaveLength(1);
    expect(closed()).toBe(true);
    if (piece?.read?.kind !== 'ok') return;
    expect(piece.read.ocr.lines.map((l) => l.text)).toEqual([
      'CORNER GROCER',
      'Oat milk',
      '1.45',
      'Rye bread',
      '2.10',
      'Apples 1kg',
      '2.30',
      'TOTAL',
      '5.85',
    ]);
    expect(piece.read.ocr.lines.every((l) => l.confidence === 100)).toBe(true);
    const done = assembleStitch(readsOf(out), 'GBP', { review: out.review });
    expect(done.kind).toBe('done');
    if (done.kind !== 'done') return;
    expect(done.draft.items.map((i) => [i.name, i.line_minor])).toEqual([
      ['Oat milk', 145],
      ['Rye bread', 210],
      ['Apples 1kg', 230],
    ]);
    expect(done.draft.total_minor).toBe(585);
    expect(done.merge?.pieces).toEqual(out.review);
    // The viewer places each item on the rendering.
    expect(done.places?.items.every((p) => p !== null)).toBe(true);
  });

  it('keeps two equal lines on two pages: pages never overlap', async () => {
    const page1 = till([
      ['Tea bags', '1.80'],
      ['Tea bags', '1.80'],
    ]);
    const page2 = till([
      ['Tea bags', '1.80'],
      ['Soap', '0.95'],
      ['TOTAL', '6.35'],
    ]);
    const { out } = await readFake([{ items: page1 }, { items: page2 }]);
    if (out.kind !== 'ok') throw new Error(out.kind);
    expect(out.pieces).toHaveLength(2);
    const done = assembleStitch(readsOf(out), 'GBP', { review: out.review });
    if (done.kind !== 'done') throw new Error(done.kind);
    expect(done.draft.items.map((i) => i.line_minor)).toEqual([180, 180, 180, 95]);
    expect(done.draft.total_minor).toBe(635);
    expect(done.warnings).toEqual([]);
  });

  it('renders a very tall page in strips cut between lines, each within the pixel cap', async () => {
    const lines: [string, string][] = [];
    for (let i = 0; i < 150; i += 1) lines.push([`Item ${i + 1}`, '1.00']);
    lines.push(['TOTAL', '150.00']);
    const height = 151 * 14 + 120;
    const { out, renders } = await readFake([
      { items: till(lines, 60, 14, height), width: 400, height },
    ]);
    if (out.kind !== 'ok') throw new Error(out.kind);
    expect(out.pieces.length).toBeGreaterThan(1);
    expect(renders.length).toBe(out.pieces.length);
    for (const r of renders) expect(r.height * 1400).toBeLessThanOrEqual(4_200_000);
    // Every line is in exactly one strip.
    const texts = out.pieces.flatMap((p) =>
      p.read?.kind === 'ok' ? p.read.ocr.lines.map((l) => l.text) : [],
    );
    expect(texts.filter((t) => t.startsWith('Item '))).toHaveLength(150);
    const done = assembleStitch(readsOf(out), 'GBP', { review: out.review });
    if (done.kind !== 'done') throw new Error(done.kind);
    // Equal-looking lines at a strip edge are kept: strips of a text page cut no row.
    expect(done.draft.items.map((i) => i.name).slice(98, 101)).toEqual([
      'Item 99',
      'Item 100',
      'Item 101',
    ]);
    expect(done.draft.items).toHaveLength(150);
    expect(done.draft.total_minor).toBe(15000);
  });

  it('leaves a scanned page for the photo reader and names it', async () => {
    const scan: PdfPagePicture = {
      pixelWidth: 1240,
      pixelHeight: 1754,
      x: 0,
      y: 0,
      width: 595,
      height: 842,
    };
    const { out } = await readFake([{ items: till(NARROW) }, { items: [], pictures: [scan] }]);
    if (out.kind !== 'ok') throw new Error(out.kind);
    expect(out.review).toEqual({ kind: 'pdf', pages: 2, pictured: [2], image: false });
    expect(out.pieces.map((p) => p.read === null)).toEqual([false, true]);
    expect(out.pieces[1]?.prepared).toBeNull();
  });

  it('reads the one tall picture of a slid PDF whole, cut at blank rows', async () => {
    // 100 by 600 pixels: a dark row every 20 rows on white, drawn 3 page heights tall.
    const width = 100;
    const height = 600;
    const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let y = 0; y < height; y += 1) {
      if (y % 20 < 8 || y % 20 >= 12) continue;
      for (let x = 10; x < 90; x += 1) rgba.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
    }
    const slid = (y: number): PdfPagePicture => ({
      pixelWidth: width,
      pixelHeight: height,
      x: 0,
      y,
      width: 595,
      height: 2526,
    });
    const { out } = await readFake(
      [0, -842, -1684].map((y) => ({ items: [], pictures: [slid(y)] })),
      { rgba, width, height },
    );
    if (out.kind !== 'ok') throw new Error(out.kind);
    expect(out.review).toEqual({ kind: 'pdf', pages: 3, pictured: [], image: true });
    expect(out.pieces.length).toBeGreaterThan(1);
    expect(out.pieces.every((p) => p.read === null)).toBe(true);
  });

  it('tells which page it is on, and how far the whole PDF is', async () => {
    const fake = fakeDoc([{ items: till(NARROW) }, { items: till(NARROW) }]);
    const told: unknown[] = [];
    await readPdf(
      {
        file: pdfFile(),
        currency: 'GBP',
        signal: new AbortController().signal,
        onStage: (stage, share, page) => told.push([stage, share, page?.index]),
      },
      depsOf(fake.doc),
    );
    expect(told).toEqual([
      ['opening', 0, undefined],
      ['page_reading', 0, 1],
      ['page_reading', 0.25, 2],
      ['page_drawing', 0.5, 1],
      ['page_drawing', 0.75, 2],
    ]);
  });

  it('says why a PDF cannot be read', async () => {
    const signal = new AbortController().signal;
    const big = {
      size: PDF_MAX_BYTES + 1,
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
    } as unknown as Blob;
    const fake = fakeDoc([{ items: till(NARROW) }]);
    expect(await readPdf({ file: big, currency: 'GBP', signal }, depsOf(fake.doc))).toEqual({
      kind: 'failed',
      failure: { kind: 'pdf_too_large' },
    });
    const many = fakeDoc(
      Array.from({ length: PDF_MAX_PAGES + 1 }, () => ({ items: till(NARROW) })),
    );
    const tooMany = await readPdf({ file: pdfFile(), currency: 'GBP', signal }, depsOf(many.doc));
    expect(tooMany).toEqual({ kind: 'failed', failure: { kind: 'pdf_too_many_pages' } });
    expect(many.closed()).toBe(true);
    const locked = await readPdf(
      { file: pdfFile(), currency: 'GBP', signal },
      depsOf(new PdfReadError('locked')),
    );
    expect(locked).toEqual({ kind: 'failed', failure: { kind: 'pdf_locked' } });
    const damaged = await readPdf(
      { file: pdfFile(), currency: 'GBP', signal },
      depsOf(new Error('bad xref')),
    );
    expect(damaged).toEqual({ kind: 'failed', failure: { kind: 'pdf_damaged' } });
    const blank = fakeDoc([{ items: [] }]);
    const empty = await readPdf({ file: pdfFile(), currency: 'GBP', signal }, depsOf(blank.doc));
    expect(empty).toEqual({ kind: 'failed', failure: { kind: 'pdf_empty' } });
  });

  it('turns a sideways page so its text reads upright', async () => {
    // The slip is drawn turned a quarter: its text runs up the page.
    const items: PdfTextItem[] = till(NARROW).map((i) => {
      const [, , , , x = 0, y = 0] = i.transform;
      // Turned a quarter to the left: each next line sits to the right of the one before.
      return { ...i, transform: [0, 9, -9, 0, 100 + (A4.height - y), x] as const };
    });
    const { out } = await readFake([{ items }]);
    if (out.kind !== 'ok') throw new Error(out.kind);
    const done = assembleStitch(readsOf(out), 'GBP', { review: out.review });
    if (done.kind !== 'done') throw new Error(done.kind);
    expect(done.draft.items.map((i) => i.line_minor)).toEqual([145, 210, 230]);
  });

  it('keeps only the lines of a strip, moved into it', () => {
    const page = {
      lines: [
        { text: 'a', bbox: { x0: 0, y0: 10, x1: 5, y1: 20 } },
        { text: 'b', bbox: { x0: 0, y0: 110, x1: 5, y1: 120 } },
      ],
      width: 50,
      height: 200,
    };
    expect(stripPage(page, { y0: 100, y1: 200 })).toEqual({
      lines: [{ text: 'b', bbox: { x0: 0, y0: 10, x1: 5, y1: 20 } }],
      width: 50,
      height: 100,
    });
  });
});

describe('pictures in the operator list', () => {
  const OPS = {
    save: 10,
    restore: 11,
    transform: 12,
    paintImageXObject: 85,
    paintInlineImageXObject: 86,
  };
  it('follows the matrix through save, transform and restore', () => {
    const fn = [OPS.save, OPS.transform, OPS.paintImageXObject, OPS.restore, OPS.paintImageXObject];
    const args = [
      [],
      [320, 0, 0, 3557, 137, -2735],
      ['img_p0_1', 737, 8192],
      [],
      ['g_d0_img_p1_1', 10, 10],
    ];
    const out = paintedPictures(fn, args, OPS);
    expect(out[0]).toEqual({
      ref: 'img_p0_1',
      picture: { pixelWidth: 737, pixelHeight: 8192, x: 137, y: -2735, width: 320, height: 3557 },
    });
    expect(out[1]?.picture).toEqual({
      pixelWidth: 10,
      pixelHeight: 10,
      x: 0,
      y: 0,
      width: 1,
      height: 1,
    });
  });
});

describe('tall pictures', () => {
  /** A screenshot: white with dark text rows. */
  function screenshot(width: number, height: number): Uint8ClampedArray {
    const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let y = 0; y < height; y += 1) {
      if (y % 30 < 10 || y % 30 >= 18) continue;
      for (let x = 20; x < width - 20; x += 3)
        rgba.fill(30, (y * width + x) * 4, (y * width + x) * 4 + 3);
    }
    return rgba;
  }

  it('cuts a long screenshot into strips at blank rows, and leaves a photo alone', () => {
    const width = 200;
    const height = 1200;
    const strips = tallPictureStrips({ rgba: screenshot(width, height), width, height });
    expect(strips).not.toBeNull();
    for (const s of strips ?? []) expect(s.y1 - s.y0).toBeLessThanOrEqual(width * 1.2);
    // Not tall: read whole.
    expect(tallPictureStrips({ rgba: screenshot(200, 300), width: 200, height: 300 })).toBeNull();
    // A camera photo: no exact white, so not digital.
    const photo = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < photo.length; i += 4)
      photo.fill(200 + ((i / 4) % 37), i, i + 3).fill(255, i + 3, i + 4);
    expect(tallPictureStrips({ rgba: photo, width, height })).toBeNull();
  });

  it('puts transparent pixels on white', () => {
    const rgba = new Uint8ClampedArray([0, 0, 0, 0, 10, 20, 30, 255]);
    expect([...cropOnWhite({ rgba, width: 1, height: 2 }, { y0: 0, y1: 2 })]).toEqual([
      255, 255, 255, 255, 10, 20, 30, 255,
    ]);
  });
});

describe('the picked files', () => {
  const signal = new AbortController().signal;
  it('tells a PDF by its type or, with no type, by its name', () => {
    expect(isPdfFile(pdfFile())).toBe(true);
    expect(isPdfFile(new File(['x'], 'r.PDF'))).toBe(true);
    expect(isPdfFile(new File(['x'], 'r.png', { type: 'image/png' }))).toBe(false);
  });

  it('never mixes a PDF with photos', async () => {
    const photo = new File(['x'], 'a.jpg', { type: 'image/jpeg' });
    expect(await planPicked([pdfFile(), photo], { currency: 'GBP', signal })).toEqual({
      kind: 'failed',
      failure: { kind: 'pdf_mixed' },
    });
    expect(await planPicked([pdfFile(), pdfFile()], { currency: 'GBP', signal })).toEqual({
      kind: 'failed',
      failure: { kind: 'pdf_mixed' },
    });
    expect(await planPicked([photo, photo], { currency: 'GBP', signal })).toEqual({
      kind: 'photos',
    });
  });

  it('gives the parts of a PDF as a photo list, text pages already read', async () => {
    const fake = fakeDoc([{ items: till(NARROW) }]);
    const plan = await planPicked(
      [pdfFile()],
      { currency: 'GBP', signal },
      { pdf: depsOf(fake.doc) },
    );
    if (plan.kind !== 'pieces') throw new Error(plan.kind);
    expect(plan.list.photos.map((p) => [p.id, p.read?.kind])).toEqual([['p1', 'ok']]);
    expect(plan.prepared).toHaveLength(1);
    expect(plan.pieces.review.kind).toBe('pdf');
  });

  it('cuts one long PNG screenshot into strips', async () => {
    const width = 200;
    const height = 1200;
    const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let y = 0; y < height; y += 1) {
      if (y % 30 < 10 || y % 30 >= 18) continue;
      rgba.fill(0, y * width * 4 + 80, y * width * 4 + 400);
    }
    const tall = {
      decode: () => Promise.resolve({ rgba, width, height }),
      encode: () => Promise.resolve(png()),
    };
    const shot = new File(['x'], 'shot.png', { type: 'image/png' });
    const plan = await planPicked([shot], { currency: 'GBP', signal }, { tall });
    if (plan.kind !== 'pieces') throw new Error(plan.kind);
    expect(plan.pieces.review).toEqual({ kind: 'screenshot', strips: plan.list.photos.length });
    expect(plan.list.photos.length).toBeGreaterThan(1);
    expect(plan.list.photos.every((p) => p.read === null && p.file.type === 'image/png')).toBe(
      true,
    );
    // A JPEG is never cut: it cannot be judged digital.
    const jpeg = new File(['x'], 'shot.jpg', { type: 'image/jpeg' });
    expect(await planPicked([jpeg], { currency: 'GBP', signal }, { tall })).toEqual({
      kind: 'photos',
    });
  });
});

describe('the pdf.js files', () => {
  it('come from the pinned package version, under the version folder, with the licence', () => {
    const sources = pdfSourceFiles();
    const paths = Object.keys(sources);
    const base = PDF_ASSET_BASE.slice(1);
    expect(PDF_ASSET_BASE).toBe(`/pdfjs/${PDF_VERSION}/`);
    expect(paths.every((p) => p.startsWith(base))).toBe(true);
    expect(paths).toContain(`${base}LICENSE`);
    expect(paths.some((p) => p.startsWith(`${base}standard_fonts/`))).toBe(true);
    expect(paths.some((p) => p.startsWith(`${base}cmaps/`))).toBe(true);
    expect(paths).toContain(`${base}wasm/openjpeg.wasm`);
    expect(paths.some((p) => p.includes('quickjs') || p.includes('nowasm'))).toBe(false);
    expect(pdfFileLeftOut('quickjs-eval.wasm')).toBe(true);
    const pkg = JSON.parse(
      readFileSync(
        sources[`${base}LICENSE`]?.replace(/LICENSE$/, 'package.json') as string,
        'utf8',
      ),
    ) as {
      version: string;
      license: string;
    };
    expect(pkg).toMatchObject({ version: PDF_VERSION, license: 'Apache-2.0' });
  });

  it('stay out of the precache and are cached on first use', () => {
    const workbox = pwaOptions.workbox;
    expect(workbox?.globIgnores).toEqual(
      expect.arrayContaining(['pdfjs/**', 'assets/pdfjs-*.js', 'assets/pdf.worker-*.js']),
    );
    const route = workbox?.runtimeCaching?.find((r) =>
      String(r.urlPattern).includes(PDF_ASSET_BASE),
    );
    expect(route).toBeDefined();
    const match = route?.urlPattern as (o: { url: URL; sameOrigin: boolean }) => boolean;
    const at = (path: string, sameOrigin = true) =>
      match({ url: new URL(`https://b.example${path}`), sameOrigin });
    expect(at(`${PDF_ASSET_BASE}cmaps/UniJIS-UCS2-H.bcmap`)).toBe(true);
    expect(at('/assets/pdfjs-AbC123_x.js')).toBe(true);
    expect(at('/assets/pdf.worker-AbC123.js')).toBe(true);
    expect(at('/assets/index-AbC123.js')).toBe(false);
    expect(at(`${PDF_ASSET_BASE}LICENSE`, false)).toBe(false);
  });
});
