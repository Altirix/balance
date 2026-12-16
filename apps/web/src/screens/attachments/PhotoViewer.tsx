import { useEffect, useId, useRef, type KeyboardEvent } from 'react';
import { t } from '../../i18n';
import type { RemotePhoto } from '../../features/attachments/fetch';
import { usePhotoFile } from './usePhotoFile';
import '../../styles/attachments.css';

const v = t.attachments.viewer;

const FOCUSABLE = 'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

interface Props {
  photo: RemotePhoto;
  canFetch: boolean;
  label: string;
  onClose: () => void;
}

/**
 * Full size view of one photo in a modal dialog. Focus moves in, Tab stays inside, Escape and the
 * Close button close it, and focus goes back to the thumbnail that opened it.
 */
export function PhotoViewer({ photo, canFetch, label, onClose }: Props) {
  const titleId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const { file, retry } = usePhotoFile(photo, canFetch);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => {
      if (opener !== null && opener.isConnected) opener.focus();
    };
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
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
          <button
            type="button"
            className="button button--secondary"
            ref={closeRef}
            onClick={onClose}
          >
            {v.close}
          </button>
        </div>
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
              <button type="button" className="button button--secondary" onClick={retry}>
                {v.retryLoad}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
