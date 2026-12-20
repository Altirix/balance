import { useEffect, useState } from 'react';
import { useObjectUrl } from '../../components/useObjectUrl';
import {
  PDF_SHEET_SIZE,
  notePdfPages,
  pdfPagePicture,
  type PdfDrawSize,
  type PdfPagePicture,
} from '../../features/attachments/pdf-view';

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

/** Page `index` (from 0) as a `blob:` URL, drawn at `size` once `file` is here. */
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
