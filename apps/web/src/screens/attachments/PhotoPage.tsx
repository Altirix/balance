import { Notice } from '../../components/Notice';
import { t } from '../../i18n';
import { PDF_ZOOM_SIZE } from '../../features/attachments/pdf-view';
import { Suspense, type ComponentProps } from 'react';
import { partOnUse, preloaded } from '../../app/lazy';
import { PdfTag } from './PhotoCard';
import { usePdfPage } from './usePdfPage';
import { canFetch, isPdf, usePhotoFile, type Item } from './usePhotoFile';
import { SheetActions } from '../../components/SheetActions';
import '../../styles/attachments.css';

const a = t.attachments;

// The zoom (and the shared pan and zoom it uses) loads apart from the start page, and early.
const loadZoom = preloaded(async () => ({ default: (await import('./ZoomPicture')).ZoomPicture }));
const ZoomPicture = partOnUse(loadZoom);

/** The picture to zoom; the plain picture shows while its code loads. */
function Zoomable(props: ComponentProps<typeof ZoomPicture>) {
  return (
    <Suspense fallback={<img src={props.url} alt={props.alt} />}>
      <ZoomPicture {...props} />
    </Suspense>
  );
}

function confirmBody(settlement: boolean, pdf: boolean): string {
  if (pdf) return settlement ? a.pdf.confirmBodySettlement : a.pdf.confirmBody;
  return settlement ? a.confirm.bodySettlement : a.confirm.body;
}

/** "Remove this photo?" (or PDF). */
export function RemoveConfirm(props: {
  settlement: boolean;
  pdf: boolean;
  failed: boolean;
  busy: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  return (
    <div
      role="alertdialog"
      aria-labelledby="photo-confirm-title"
      aria-describedby="photo-confirm-body"
      className="confirm"
    >
      <h2 id="photo-confirm-title">{props.pdf ? a.pdf.confirmTitle : a.confirm.title}</h2>
      <p id="photo-confirm-body">{confirmBody(props.settlement, props.pdf)}</p>
      <Notice tone="error" role="alert">
        {props.failed && a.confirm.failed}
      </Notice>
      <SheetActions
        primary={{ label: a.confirm.yes, danger: true, disabled: props.busy, onClick: props.onYes }}
        secondary={{
          label: props.pdf ? a.pdf.keep : a.confirm.no,
          autoFocus: true,
          onClick: props.onNo,
        }}
      />
    </div>
  );
}

/** The full photo or a page of a PDF, to zoom in place, or why it does not show. */
export function PhotoPage(props: { item: Item; page: number }) {
  const { item, page } = props;
  const { file, retry } = usePhotoFile(item.photo, canFetch(item));
  const pdf = isPdf(item);
  const blob = pdf && file.status === 'ready' ? file.blob : null;
  const drawn = usePdfPage(item.photo.id, blob, page);
  const { width, height } = item.photo.data;
  if (file.status === 'ready' && pdf) {
    if (drawn.status === 'error') return <p role="alert">{a.pdf.failed}</p>;
    if (drawn.status === 'loading') return <p role="status">{a.pdf.loading}</p>;
    return (
      <div className="photos__pdf">
        <Zoomable
          url={drawn.url}
          width={drawn.width}
          height={drawn.height}
          alt={a.pdf.alt(page + 1, drawn.pages)}
          sharper={(box) => <SharperPage id={item.photo.id} file={blob} page={page} {...box} />}
        />
        <PdfTag />
      </div>
    );
  }
  if (file.status === 'ready' && width !== null && height !== null) {
    return <Zoomable url={file.url} width={width} height={height} alt={a.viewer.alt} />;
  }
  if (file.status === 'ready') return <img src={file.url} alt={a.viewer.alt} />;
  if (file.status === 'error') {
    return (
      <div className="stack">
        <p role="alert">{a.viewer.loadFailed}</p>
        <button type="button" className="button button--secondary" onClick={retry}>
          {a.viewer.retryLoad}
        </button>
      </div>
    );
  }
  return <p role="status">{file.status === 'loading' ? a.viewer.loading : a.viewer.unavailable}</p>;
}

/** A PDF page drawn sharper, over the sheet's drawing while zoomed in; drawn only then. */
function SharperPage(props: {
  id: string;
  file: Blob | null;
  page: number;
  width: number;
  height: number;
}) {
  const sharp = usePdfPage(props.id, props.file, props.page, PDF_ZOOM_SIZE);
  if (sharp.status !== 'ready') return null;
  return (
    <image href={sharp.url} width={props.width} height={props.height} preserveAspectRatio="none" />
  );
}
