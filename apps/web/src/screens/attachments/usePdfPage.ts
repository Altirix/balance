import { useEffect, useState } from 'react';
import { useObjectUrl } from '../../components/useObjectUrl';
import { pdfPagePicture } from '../../features/attachments/pdf-view';

/** A drawn page of a PDF attachment, or why it does not show yet. */
export type PdfPage =
  { status: 'loading' } | { status: 'ready'; url: string; pages: number } | { status: 'error' };

/**
 * Page `index` (from 0) of a PDF attachment as a `blob:` URL, drawn once `file` is on this
 * device, with the page count of the file. The URL is revoked when it is no longer shown.
 */
export function usePdfPage(id: string, file: Blob | null, index: number): PdfPage {
  const [drawn, setDrawn] = useState<{ picture: Blob; pages: number } | 'error' | null>(null);
  useEffect(() => {
    setDrawn(null);
    if (file === null) return;
    let live = true;
    pdfPagePicture(id, file, index).then(
      (result) => live && setDrawn(result),
      () => live && setDrawn('error'),
    );
    return () => {
      live = false;
    };
  }, [id, file, index]);
  const url = useObjectUrl(drawn === null || drawn === 'error' ? null : drawn.picture);
  if (drawn === 'error') return { status: 'error' };
  if (drawn === null || url === null) return { status: 'loading' };
  return { status: 'ready', url, pages: drawn.pages };
}
