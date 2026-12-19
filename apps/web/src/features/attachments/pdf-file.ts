import { MAX_PDF_ATTACHMENT_BYTES, PDF_MIME, readPdfFile, sniffPdf } from '@balance/schema';
import { fitWithin, ImageError, MAX_IMAGE_SIDE, plainBytes, sha256Hex } from './image';
import type { OpenPdf } from './pdf-view';
import { isRecord } from '../../workers/owner-message';

/*
 * Makes a stored PDF (a bill) from a picked file (D19). Unlike a photo it is kept as it came, so
 * it is checked the way the server checks it (`readPdfFile`): a whole PDF, within its size limit,
 * with no scripts, actions or embedded files. The file is opened once with pdf.js, which proves it
 * is not locked or damaged and gives the first page size for its tile.
 */

/** A PDF ready to store and upload. Same shape as a prepared photo. */
export interface PreparedPdf {
  blob: Blob;
  width: number;
  height: number;
  bytes: number;
  mime: typeof PDF_MIME;
  sha256: string;
}

/** File types the "+" pickers of an expense or payment offer: photos, and PDFs such as bills. */
export const ATTACHMENT_ACCEPT = `image/*,${PDF_MIME},.pdf`;

/** Bytes read from the start of a file to tell a PDF from a photo. */
const SNIFF_BYTES = 16;

const openInApp: OpenPdf = async (bytes) =>
  (await import('../scan/pdf/lib')).browserPdf.open(bytes);

/** True when the picked file is a PDF, by its first bytes, its type or its name. */
export async function looksLikePdf(file: Blob): Promise<boolean> {
  if (file.type === PDF_MIME) return true;
  if (file instanceof File && /\.pdf$/i.test(file.name)) return true;
  return sniffPdf(new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer()));
}

/** The first page size in points, upright, capped like a photo (the schema caps both sides). */
async function firstPageSize(bytes: Uint8Array, open: OpenPdf) {
  let doc: Awaited<ReturnType<OpenPdf>>;
  try {
    // pdf.js may take the buffer over to its worker: it gets a copy.
    doc = await open(bytes.slice());
  } catch (error) {
    const locked = isRecord(error) && error.code === 'locked';
    throw new ImageError(locked ? 'pdf-locked' : 'pdf-damaged', { cause: error });
  }
  try {
    const page = await doc.page(0);
    const view = page.viewport(1, page.rotate);
    const size = {
      width: Math.max(1, Math.round(view.width)),
      height: Math.max(1, Math.round(view.height)),
    };
    return fitWithin(size, MAX_IMAGE_SIDE);
  } catch (error) {
    throw new ImageError('pdf-damaged', { cause: error });
  } finally {
    await doc.close().catch(() => undefined);
  }
}

/** Checks a picked PDF and hashes it. Throws `ImageError` for every refusal. */
export async function preparePdf(file: Blob, open: OpenPdf = openInApp): Promise<PreparedPdf> {
  if (file.size > MAX_PDF_ATTACHMENT_BYTES) throw new ImageError('pdf-too-large');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const report = readPdfFile(bytes);
  if (!report.header || !report.ended) throw new ImageError('pdf-damaged');
  if (report.active.length > 0) throw new ImageError('pdf-active');
  const size = await firstPageSize(bytes, open);
  return {
    blob: file.type === PDF_MIME ? file : new Blob([plainBytes(bytes)], { type: PDF_MIME }),
    ...size,
    bytes: bytes.length,
    mime: PDF_MIME,
    sha256: await sha256Hex(bytes),
  };
}
