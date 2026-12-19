import { t } from '../../i18n';
import { canFetch, isPdf, usePhotoFile, type Item } from './usePhotoFile';
import { usePdfPage } from './usePdfPage';

const a = t.attachments;

interface CardProps {
  item: Item;
  n: number;
  total: number;
  settlement: boolean;
  onOpen: () => void;
}

/** One 72px thumbnail with a small status dot; a PDF shows its first page and a PDF tag. */
export function PhotoCard({ item, n, total, settlement, onOpen }: CardProps) {
  const { file } = usePhotoFile(item.photo, canFetch(item));
  const pdf = isPdf(item);
  const page = usePdfPage(item.photo.id, pdf && file.status === 'ready' ? file.blob : null, 0);
  const { local } = item;
  // A sent photo is like one from another device: no dot (board ExpenseDetailPhotos).
  const stateText =
    local === null || local === 'remote' || local === 'uploaded'
      ? null
      : local === 'draft' && settlement
        ? a.states.draftSettlement
        : a.states[local];
  const placeholder = {
    loading: t.common.loading,
    missing: a.thumb.unavailable,
    error: a.thumb.loadFailed,
  };
  const { width, height } = item.photo.data;
  const size = width === null || height === null ? {} : { width, height };
  // A PDF waits for its file, then for its first page to be drawn.
  const shown = pdf && file.status === 'ready' ? page : file;
  return (
    <li className="photos__item">
      <button
        type="button"
        className="photos__thumb"
        aria-label={pdf ? a.section.openPdf(n, total) : a.section.open(n, total)}
        onClick={onOpen}
      >
        {shown.status === 'ready' ? (
          <img
            className={pdf ? 'photos__image photos__image--page' : 'photos__image'}
            src={shown.url}
            {...size}
            alt=""
          />
        ) : (
          <span className="photos__placeholder">{placeholder[shown.status]}</span>
        )}
      </button>
      {pdf ? <PdfTag /> : null}
      {stateText !== null ? (
        <span className={`photos__dot photos__dot--${local}`} title={stateText}>
          <span className="photos__state">{stateText}</span>
        </span>
      ) : null}
    </li>
  );
}

/** The PDF tag on a tile and on a page of the sheet (shared badge). */
export function PdfTag() {
  return (
    <span className="badge badge--accent photos__kind" aria-hidden="true">
      {a.pdf.kind}
    </span>
  );
}
