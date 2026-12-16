import { useEffect, useId, useRef, type KeyboardEvent } from 'react';
import { t } from '../../i18n';
import type { RemotePhoto } from '../../features/attachments/fetch';
import { usePhotoFile } from './usePhotoFile';
import '../../styles/attachments.css';

const v = t.attachments.viewer;

const FOCUSABLE = 'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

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
 * Full size view of one photo in a modal dialog on a dark backdrop. Previous and Next buttons
 * and the arrow keys move through the photos of the owner, and "1 of 5" says where you are.
 * Focus moves in, Tab stays inside, Escape and the Close button close it, and focus goes back to
 * the thumbnail that opened it.
 */
export function PhotoViewer({ photos, index, label, onIndex, onClose }: Props) {
  const titleId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const total = photos.length;
  const current = photos[index];

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => {
      if (opener !== null && opener.isConnected) opener.focus();
    };
  }, []);

  function go(next: number) {
    if (next >= 0 && next < total) onIndex(next);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      go(index - 1);
      return;
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      go(index + 1);
      return;
    }
    if (event.key !== 'Tab') return;
    const items = [...(rootRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
    const first = items[0];
    const last = items[items.length - 1];
    if (first === undefined || last === undefined) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  if (current === undefined) return null;

  return (
    <div className="photo-viewer" role="presentation" onKeyDown={onKeyDown}>
      <div
        className="photo-viewer__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={rootRef}
      >
        <div className="photo-viewer__bar">
          <h2 id={titleId} className="photo-viewer__title">
            {label}
          </h2>
          <button type="button" className="photo-viewer__button" ref={closeRef} onClick={onClose}>
            {t.common.close}
          </button>
        </div>
        <ViewerImage key={current.photo.id} {...current} />
        <div className="photo-viewer__nav">
          {total > 1 ? (
            <button
              type="button"
              className="photo-viewer__button"
              disabled={index === 0}
              onClick={() => go(index - 1)}
            >
              {v.previous}
            </button>
          ) : null}
          <p className="photo-viewer__counter" aria-live="polite">
            {v.counter(index + 1, total)}
          </p>
          {total > 1 ? (
            <button
              type="button"
              className="photo-viewer__button"
              disabled={index === total - 1}
              onClick={() => go(index + 1)}
            >
              {t.common.next}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function ViewerImage({ photo, canFetch }: ViewerPhoto) {
  const { file, retry } = usePhotoFile(photo, canFetch);
  return (
    <div className="photo-viewer__body">
      {file.status === 'ready' ? (
        <img
          className="photo-viewer__image"
          src={file.url}
          width={photo.data.width}
          height={photo.data.height}
          alt={v.alt}
        />
      ) : file.status === 'loading' ? (
        <p role="status">{v.loading}</p>
      ) : file.status === 'missing' ? (
        <p role="status">{v.unavailable}</p>
      ) : (
        <>
          <p role="alert">{v.loadFailed}</p>
          <button type="button" className="photo-viewer__button" onClick={retry}>
            {v.retryLoad}
          </button>
        </>
      )}
    </div>
  );
}
