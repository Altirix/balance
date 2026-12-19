import {
  ocrPageFromTextItems,
  PDF_PAGE_MAX_CELLS,
  type PdfMatrix,
  type PdfTextItem,
} from '@balance/receipt-reader';

/*
 * The printed lines of a PDF page, for the magnifier of the Photos sheet and the full-screen view:
 * a lens over a line widens to show all of it. Read from the page's own text layer (no OCR), so a
 * scanned page has none. Loaded with pdf.js, apart from the start page.
 */

/** A box on the page, as shares (0 to 1) of the drawn page's width and height. */
export interface PageLine {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Boxes that overlap by at least this share of the shorter one's height are on one line. */
const SAME_ROW = 0.5;

type Box = { x0: number; y0: number; x1: number; y1: number };

/** The cells of one printed line (columns of a bill: label, dates, amount) joined into one box. */
export function wholeLines(boxes: readonly Box[]): Box[] {
  const rows: Box[] = [];
  for (const box of [...boxes].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)) {
    const row = rows.find((r) => {
      const overlap = Math.min(r.y1, box.y1) - Math.max(r.y0, box.y0);
      return overlap >= SAME_ROW * Math.min(r.y1 - r.y0, box.y1 - box.y0);
    });
    if (row === undefined) rows.push({ ...box });
    else {
      row.x0 = Math.min(row.x0, box.x0);
      row.y0 = Math.min(row.y0, box.y0);
      row.x1 = Math.max(row.x1, box.x1);
      row.y1 = Math.max(row.y1, box.y1);
    }
  }
  return rows;
}

/** The whole printed lines of a page drawn at `viewport` (`width` by `height` pixels). */
export function pageLines(
  items: readonly PdfTextItem[],
  viewport: PdfMatrix,
  width: number,
  height: number,
): PageLine[] {
  const page = ocrPageFromTextItems(items, { viewport, width, height });
  // The same cap as the bill reader's rows: a crafted page of many thousand lines must not hold
  // the page's thread (review IP-2). Lines past it get no magnifier box.
  const boxes = page.lines
    .slice(0, PDF_PAGE_MAX_CELLS)
    .flatMap((l) => (l.bbox == null ? [] : [l.bbox]));
  return wholeLines(boxes).map((b) => ({
    x: b.x0 / width,
    y: b.y0 / height,
    w: (b.x1 - b.x0) / width,
    h: (b.y1 - b.y0) / height,
  }));
}
