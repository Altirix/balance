import { PDF_ZOOM_SIZE } from '../../features/attachments/pdf-view';
import { t } from '../../i18n';
import { useSize } from '../receipt-pictures/useViewer';
import { canFetch, isPdf, usePhotoFile, type Item } from './usePhotoFile';
import { usePdfPage } from './usePdfPage';
import { ZoomView, type ZoomPicture } from './ZoomView';

const a = t.attachments;

/**
 * The photo or PDF page of the Photos sheet full screen, to zoom. A PDF page shows at the
 * sheet's size at once (already drawn) and is swapped for a sharper drawing when that is ready.
 */
export default function ZoomPage(props: {
  item: Item;
  page: number;
  counter: string | null;
  back: boolean;
  forward: boolean;
  onTurn: (step: -1 | 1) => void;
  onClose: () => void;
}) {
  const { item, page } = props;
  const { file } = usePhotoFile(item.photo, canFetch(item));
  const pdf = isPdf(item);
  const blob = file.status === 'ready' ? file.blob : null;
  const id = item.photo.id;
  const sheet = usePdfPage(id, pdf ? blob : null, page);
  const sharp = usePdfPage(id, pdf ? blob : null, page, PDF_ZOOM_SIZE);
  const { width, height } = item.photo.data;
  const known = width !== null && height !== null ? { width, height } : null;
  const size = useSize(pdf ? null : blob, pdf ? null : known);
  let picture: ZoomPicture | null = null;
  let status: string = pdf ? a.pdf.loading : a.viewer.loading;
  if (pdf) {
    const drawn = sharp.status === 'ready' ? sharp : sheet;
    if (drawn.status === 'ready') {
      picture = { ...drawn, alt: a.pdf.alt(page + 1, drawn.pages) };
    } else if (sheet.status === 'error' || sharp.status === 'error') status = a.pdf.failed;
  } else if (file.status === 'ready' && size !== null) {
    picture = { url: file.url, ...size, alt: a.viewer.alt };
  }
  if (file.status === 'error') status = a.viewer.loadFailed;
  if (file.status === 'missing') status = a.viewer.unavailable;
  return (
    <ZoomView
      title={pdf ? a.pdf.kind : a.viewer.title}
      picture={picture}
      status={status}
      counter={props.counter}
      back={props.back}
      forward={props.forward}
      onTurn={props.onTurn}
      onClose={props.onClose}
    />
  );
}
