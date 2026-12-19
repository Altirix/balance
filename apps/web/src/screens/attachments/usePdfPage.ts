import { useEffect, useState } from 'react';
import { useObjectUrl } from '../../components/useObjectUrl';
import {
  PDF_SHEET_SIZE,
  notePdfPages,
  pdfPagePicture,
  type PdfDrawSize,
  type PdfPagePicture,
} from '../../features/attachments/pdf-view';

/** A drawn page of a PDF attachment, or why it does not show yet. */
export type PdfPage =
  | { status: 'loading' }
  | {
      status: 'ready';
      url: string;
      width: number;
      height: number;
      lines: PdfPagePicture['lines'];
      pages: number;
    }
  | { status: 'error' };

/**
 * Page `index` (from 0) of a PDF attachment as a `blob:` URL, drawn once `file` is on this
 * device at `size`, with its size in pixels and the page count of the file. The URL is revoked
 * when it is no longer shown.
 */
export function usePdfPage(
  id: string,
  file: Blob | null,
  index: number,
  size: PdfDrawSize = PDF_SHEET_SIZE,
): PdfPage {
  const [drawn, setDrawn] = useState<PdfPagePicture | 'error' | null>(null);
  useEffect(() => {
    setDrawn(null);
    if (file === null) return;
    let live = true;
    pdfPagePicture(id, file, index, undefined, size).then(
      (result) => {
        notePdfPages(id, result.pages);
        if (live) setDrawn(result);
      },
      () => live && setDrawn('error'),
    );
    return () => {
      live = false;
    };
  }, [id, file, index, size]);
  const url = useObjectUrl(drawn === null || drawn === 'error' ? null : drawn.picture);
  if (drawn === 'error') return { status: 'error' };
  if (drawn === null || url === null) return { status: 'loading' };
  const { width, height, lines, pages } = drawn;
  return { status: 'ready', url, width, height, lines, pages };
}
