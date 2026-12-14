import { useId, type KeyboardEvent } from 'react';
import { useModal } from '../../components/useModal';
import type { RemotePhoto } from '../../features/attachments/photos';
import { t } from '../../i18n';
import { usePhotoFile } from './usePhotoFile';
import '../../styles/attachments.css';

const v = t.attachments.viewer;

interface ViewerPhoto {
  photo: RemotePhoto;
  canFetch: boolean;
}

interface Props {
  photos: readonly ViewerPhoto[];
  /** Index of the photo that shows. */
  index: number;
  label: string;
  onIndex: (index: number) => void;
  onClose: () => void;
}

/**
 * Full size view of one photo in a modal dialog on a dark backdrop. Previous and Next and the
 * arrow keys move through the photos of the owner, and "1 of 5" says where you are.
 */
export function PhotoViewer({ photos, index, label, onIndex, onClose }: Props) {
  const titleId = useId();
  const modal = useModal(onClose, false);
  const total = photos.length;
  const current = photos[index];
  const go = (next: number) => {
    if (next >= 0 && next < total) onIndex(next);
  };
  const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const delta = step[event.key];
    if (delta === undefined) {
      modal.onKeyDown(event);
      return;
    }
    event.preventDefault();
    go(index + delta);
  }

  if (current === undefined) return null;
  const navButton = (delta: number, text: string, off: boolean) =>
    total > 1 ? (
      <button
        type="button"
        className="photo-viewer__button"
        disabled={off}
        onClick={() => go(index + delta)}
      >
        {text}
      </button>
    ) : null;

  return (
    <div className="photo-viewer" role="presentation" onKeyDown={onKeyDown}>
      <div
        className="photo-viewer__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={modal.rootRef}
      >
        <div className="photo-viewer__bar">
          <h2 id={titleId} className="photo-viewer__title">
            {label}
          </h2>
          <button
            type="button"
            className="photo-viewer__button"
            ref={modal.keepRef}
            onClick={onClose}
          >
            {t.common.close}
          </button>
        </div>
        <ViewerImage key={current.photo.id} {...current} />
        <div className="photo-viewer__nav">
          {navButton(-1, v.previous, index === 0)}
          <p className="photo-viewer__counter" aria-live="polite">
            {v.counter(index + 1, total)}
          </p>
          {navButton(1, t.common.next, index === total - 1)}
        </div>
      </div>
    </div>
  );
}

function ViewerImage({ photo, canFetch }: ViewerPhoto) {
  const { file, retry } = usePhotoFile(photo, canFetch);
  const { width, height } = photo.data;
  return (
    <div className="photo-viewer__body">
      {file.status === 'ready' ? (
        <img className="photo-viewer__image" src={file.url} {...{ width, height }} alt={v.alt} />
      ) : file.status === 'error' ? (
        <>
          <p role="alert">{v.loadFailed}</p>
          <button type="button" className="photo-viewer__button" onClick={retry}>
            {v.retryLoad}
          </button>
        </>
      ) : (
        <p role="status">{file.status === 'loading' ? v.loading : v.unavailable}</p>
      )}
    </div>
  );
}
