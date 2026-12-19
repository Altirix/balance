import { Notice } from '../../components/Notice';
import { t } from '../../i18n';
import { MagnifiedPicture } from './MagnifiedPicture';
import { PdfTag } from './PhotoCard';
import { usePdfPage } from './usePdfPage';
import { canFetch, isPdf, usePhotoFile, type Item } from './usePhotoFile';

const a = t.attachments;

function confirmBody(settlement: boolean, pdf: boolean): string {
  if (pdf) return settlement ? a.pdf.confirmBodySettlement : a.pdf.confirmBody;
  return settlement ? a.confirm.bodySettlement : a.confirm.body;
}

/** "Remove this photo?" (or PDF) with Remove and Keep. */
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
      <div className="button-row">
        <button
          type="button"
          className="button button--danger"
          disabled={props.busy}
          onClick={props.onYes}
        >
          {a.confirm.yes}
        </button>
        <button type="button" className="button button--secondary" autoFocus onClick={props.onNo}>
          {props.pdf ? a.pdf.keep : a.confirm.no}
        </button>
      </div>
    </div>
  );
}

/** One page of the Photos sheet: the full photo or a page of a PDF, or why it does not show. */
export function PhotoPage(props: { item: Item; page: number }) {
  const { item, page } = props;
  const { file, retry } = usePhotoFile(item.photo, canFetch(item));
  const pdf = isPdf(item);
  const drawn = usePdfPage(item.photo.id, pdf && file.status === 'ready' ? file.blob : null, page);
  const { width, height } = item.photo.data;
  if (file.status === 'ready' && pdf) {
    if (drawn.status === 'error') return <p role="alert">{a.pdf.failed}</p>;
    if (drawn.status === 'loading') return <p role="status">{a.pdf.loading}</p>;
    return (
      <div className="photos__pdf">
        <MagnifiedPicture
          url={drawn.url}
          width={drawn.width}
          height={drawn.height}
          lines={drawn.lines}
          alt={a.pdf.alt(page + 1, drawn.pages)}
          className="photos-sheet__picture"
        />
        <PdfTag />
      </div>
    );
  }
  if (file.status === 'ready' && width !== null && height !== null) {
    return (
      <MagnifiedPicture
        url={file.url}
        width={width}
        height={height}
        alt={a.viewer.alt}
        className="photos-sheet__picture"
      />
    );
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
