import { describe, expect, it, vi } from 'vitest';
import { MAX_PDF_ATTACHMENT_BYTES, PDF_MIME } from '@balance/schema';
import { ImageError, sha256Hex } from '../src/features/attachments/image';
import { looksLikePdf, preparePdf } from '../src/features/attachments/pdf-file';
import type { OpenPdf } from '../src/features/attachments/pdf-view';

/*
 * The check of a picked PDF (a bill) before it is stored on an expense: the same refusals as the
 * server, a first page size for its tile, and the file kept as it came. pdf.js is a stand-in.
 */

/** A small whole PDF. `body` goes between the header and the end marker. */
function pdfBytes(body = '1 0 obj << /Type /Catalog >> endobj', end = '%%EOF\n'): Uint8Array {
  return new TextEncoder().encode(`%PDF-1.7\n${body}\ntrailer << /Root 1 0 R >>\n${end}`);
}

/** pdf.js stand-in: an open document whose first page is `width` x `height` points. */
function opener(width: number, height: number, rotate = 0): OpenPdf {
  return vi.fn(async () => ({
    pageCount: 1,
    page: async () => ({
      facts: {} as never,
      items: [],
      rotate,
      viewport: (scale: number, rotation: number) => {
        const turned = rotation % 180 !== 0;
        return {
          transform: [scale, 0, 0, scale, 0, 0] as never,
          width: (turned ? height : width) * scale,
          height: (turned ? width : height) * scale,
        };
      },
    }),
    render: async () => new Blob(),
    picture: async () => null,
    close: async () => undefined,
  }));
}

function refusing(error: unknown): OpenPdf {
  return vi.fn(async () => {
    throw error;
  });
}

async function codeOf(work: Promise<unknown>): Promise<string> {
  const error = await work.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ImageError);
  return (error as ImageError).code;
}

describe('preparePdf', () => {
  it('keeps a clean PDF as it came, with its hash and the first page size in points', async () => {
    const bytes = pdfBytes();
    const prepared = await preparePdf(new File([bytes as BlobPart], 'bill.pdf'), opener(595, 842));

    expect(prepared).toMatchObject({
      mime: PDF_MIME,
      width: 595,
      height: 842,
      bytes: bytes.length,
      sha256: await sha256Hex(bytes),
    });
    expect(prepared.blob.type).toBe(PDF_MIME);
    expect(await sha256Hex(new Uint8Array(await prepared.blob.arrayBuffer()))).toBe(
      prepared.sha256,
    );
  });

  it('gives a turned page upright, and caps a very large page at 1600 on its long side', async () => {
    const turned = await preparePdf(new Blob([pdfBytes() as BlobPart]), opener(595, 842, 90));
    expect(turned).toMatchObject({ width: 842, height: 595 });

    const poster = await preparePdf(new Blob([pdfBytes() as BlobPart]), opener(3200, 1000));
    expect(poster).toMatchObject({ width: 1600, height: 500 });
  });

  it('refuses a PDF over the 5 MB limit before it is opened', async () => {
    const open = opener(595, 842);
    const big = new Blob([new Uint8Array(MAX_PDF_ATTACHMENT_BYTES + 1)]);

    expect(await codeOf(preparePdf(big, open))).toBe('pdf-too-large');
    expect(open).not.toHaveBeenCalled();
  });

  it('refuses a PDF with scripts, actions or attached files, as the server would', async () => {
    for (const body of [
      '<< /S /JavaScript /JS (app.alert(1)) >>',
      '<< /OpenAction 2 0 R >>',
      '<< /EmbeddedFiles 3 0 R >>',
      '<< /S /J#61vaScript >>',
    ]) {
      const file = new Blob([pdfBytes(body) as BlobPart]);
      expect(await codeOf(preparePdf(file, opener(595, 842)))).toBe('pdf-active');
    }
  });

  it('refuses a cut-off file, or one that is not a PDF inside', async () => {
    const cut = new Blob([pdfBytes(undefined, '') as BlobPart]);
    expect(await codeOf(preparePdf(cut, opener(595, 842)))).toBe('pdf-damaged');

    const fake = new File(['GIF89a'], 'bill.pdf', { type: PDF_MIME });
    expect(await codeOf(preparePdf(fake, opener(595, 842)))).toBe('pdf-damaged');
  });

  it('says a locked PDF is locked, and any other file pdf.js cannot open is damaged', async () => {
    const file = new Blob([pdfBytes() as BlobPart]);
    expect(await codeOf(preparePdf(file, refusing({ code: 'locked' })))).toBe('pdf-locked');
    expect(await codeOf(preparePdf(file, refusing(new Error('bad xref'))))).toBe('pdf-damaged');
  });
});

describe('looksLikePdf', () => {
  it('tells a PDF by its type, its name or its first bytes, and a photo from none of them', async () => {
    expect(await looksLikePdf(new Blob(['x'], { type: PDF_MIME }))).toBe(true);
    expect(await looksLikePdf(new File(['x'], 'Bill.PDF'))).toBe(true);
    expect(await looksLikePdf(new Blob([pdfBytes() as BlobPart]))).toBe(true);
    expect(await looksLikePdf(new File(['\xff\xd8\xff'], 'a.jpg', { type: 'image/jpeg' }))).toBe(
      false,
    );
  });
});
