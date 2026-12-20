import { MAX_PDF_ATTACHMENT_BYTES, PDF_MIME, readPdfFile, sniffPdf } from '@balance/schema';
import { fitWithin, ImageError, MAX_IMAGE_SIDE, plainBytes, sha256Hex } from './image';
import { openInApp, type OpenPdf } from './pdf-view';
import { isRecord } from '../../workers/owner-message';

// A stored PDF (a bill, D19) is kept as it came, so it is checked as the server checks it
// (`readPdfFile`): whole, within its size limit, with no scripts, actions or embedded files. pdf.js
// opens it once to prove it is not locked or damaged and to size its tile.

export interface PreparedPdf {
  blob: Blob;
  width: number;
  height: number;
  bytes: number;
  mime: typeof PDF_MIME;
  sha256: string;
}

/** What the "+" pickers offer: photos and PDFs. */
export const ATTACHMENT_ACCEPT = `image/*,${PDF_MIME},.pdf`;

const SNIFF_BYTES = 16;

/** By its type, its name or its first bytes. */
export async function looksLikePdf(file: Blob): Promise<boolean> {
  if (file.type === PDF_MIME) return true;
  if (file instanceof File && /\.pdf$/i.test(file.name)) return true;
  return sniffPdf(new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer()));
}

/** The first page size in points, upright, capped like a photo. */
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

/** Throws `ImageError` for every refusal. */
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
