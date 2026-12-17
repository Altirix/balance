import {
  billRows,
  ocrPageFromTextItems,
  readBill,
  type BillReading,
} from '@balance/receipt-reader';
import { PDF_MAX_BYTES, PDF_MAX_PAGES } from '../scan/pdf/constants';
import type { PdfDeps } from '../scan/pdf/read';

/*
 * A supplier's bill file to its lines (17 Dec, Check the bill). A PDF is read from its own text
 * layer, page by page, into rows (`billRows`), and the rows of every page go to the bill reader
 * together. A PDF with no text (a scan) reads as `no_text`: photos of bills come with the reader
 * of the backup zip.
 */

export type BillFileResult =
  | { readonly kind: 'ok'; readonly reading: BillReading }
  | { readonly kind: 'failed'; readonly reason: 'not_pdf' | 'too_large' | 'no_text' | 'damaged' };

/** The scale pages are laid out at: only the boxes' sizes depend on it, not the text. */
const SCALE = 2;

export async function readBillFile(file: File, deps?: PdfDeps): Promise<BillFileResult> {
  if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
    return { kind: 'failed', reason: 'not_pdf' };
  }
  if (file.size > PDF_MAX_BYTES) return { kind: 'failed', reason: 'too_large' };
  const pdf = deps ?? (await import('../scan/pdf/lib')).browserPdf;
  let doc: Awaited<ReturnType<PdfDeps['open']>> | null = null;
  try {
    doc = await pdf.open(new Uint8Array(await file.arrayBuffer()));
    const rows: string[] = [];
    for (let i = 0; i < Math.min(doc.pageCount, PDF_MAX_PAGES); i += 1) {
      const page = await doc.page(i);
      const view = page.viewport(SCALE, 0);
      const ocr = ocrPageFromTextItems(page.items, {
        viewport: view.transform,
        width: Math.round(view.width),
        height: Math.round(view.height),
      });
      rows.push(...billRows(ocr));
    }
    const reading = readBill(rows);
    if (reading.lines.length === 0) return { kind: 'failed', reason: 'no_text' };
    return { kind: 'ok', reading };
  } catch {
    return { kind: 'failed', reason: 'damaged' };
  } finally {
    await doc?.close().catch(() => undefined);
  }
}
