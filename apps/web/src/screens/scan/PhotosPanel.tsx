import { useRef, useState, type ChangeEvent } from 'react';
import { t } from '../../i18n';
import type { ScanPhoto } from '../../features/scan/stitch/photos';
import { Notice } from '../expenses/fields';

interface PhotosPanelProps {
  photos: readonly ScanPhoto[];
  /** Small pictures by photo ID. A missing or null one shows the number. */
  thumbs: Readonly<Record<string, string | null>>;
  max: number;
  /** True when the member changed the lines: reading again will replace them. */
  edited: boolean;
  /** Why the last change of the photos did not work, or null. */
  notice: string | null;
  onAdd: (files: File[]) => void;
  onRetake: (id: string, file: File) => void;
  onRemove: (id: string) => void;
  /** Set on a draft that the server read: a change sends all the photos again. */
  server?: { hosted: boolean };
}

/**
 * The photos of a receipt in the order of the list, with a way to add another, retake one, or
 * remove one. A change reads the receipt again, which replaces the lines. When the member edited
 * them, the change waits for a yes first.
 */
export function PhotosPanel({
  photos,
  thumbs,
  max,
  edited,
  notice,
  onAdd,
  onRetake,
  onRemove,
  server,
}: PhotosPanelProps) {
  const s = t.scan.stitch;
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const retake = useRef<HTMLInputElement>(null);
  const target = useRef<string | null>(null);
  const [pending, setPending] = useState<(() => void) | null>(null);
  const full = photos.length >= max;

  const guard = (action: () => void) => {
    if (edited) setPending(() => action);
    else action();
  };

  const added = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length > 0) guard(() => onAdd(files));
  };

  const retaken = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    const id = target.current;
    event.target.value = '';
    if (file !== undefined && id !== null) guard(() => onRetake(id, file));
  };

  return (
    <section className="stack" aria-labelledby="scan-photos-title" data-testid="scan-photos">
      <h2 id="scan-photos-title" className="card__title">
        {s.heading}
      </h2>
      <ol className="scan-photos">
        {photos.map((photo, i) => {
          const url = thumbs[photo.id] ?? null;
          const bad = photo.read?.kind === 'bad';
          return (
            <li key={photo.id} className="scan-photo" data-state={bad ? 'bad' : 'ok'}>
              {url === null ? (
                <span className="scan-photo__number" aria-hidden="true">
                  {i + 1}
                </span>
              ) : (
                <img className="scan-photo__image" src={url} alt={s.thumbAlt(i + 1)} />
              )}
              <span className="scan-photo__label">
                {s.photoLabel(i + 1)}
                {bad ? `. ${s.couldNotRead}` : ''}
              </span>
              <div className="scan-photo__actions">
                <button
                  type="button"
                  className="button button--secondary"
                  onClick={() => {
                    target.current = photo.id;
                    retake.current?.click();
                  }}
                >
                  {s.retake(i + 1)}
                </button>
                <button
                  type="button"
                  className="button button--danger"
                  onClick={() => guard(() => onRemove(photo.id))}
                >
                  {s.remove(i + 1)}
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      <p className="field__hint">{s.tip}</p>
      {server === undefined ? null : (
        <p className="field__hint" data-testid="scan-photos-resend">
          {s.serverResend(server.hosted)}
        </p>
      )}
      {notice !== null ? (
        <Notice tone="error" role="alert">
          {notice}
        </Notice>
      ) : null}
      {pending !== null ? (
        <div className="stack" data-testid="scan-photos-confirm">
          <Notice role="alert">{s.editsWarning}</Notice>
          <button
            type="button"
            className="button button--block"
            onClick={() => {
              const action = pending;
              setPending(null);
              action();
            }}
          >
            {s.editsConfirm}
          </button>
          <button
            type="button"
            className="button button--secondary button--block"
            onClick={() => setPending(null)}
          >
            {t.common.keepMyEdits}
          </button>
        </div>
      ) : full ? (
        <p className="field__hint">{s.limit(max)}</p>
      ) : (
        <div className="stack">
          <button
            type="button"
            className="button button--secondary button--block"
            onClick={() => camera.current?.click()}
          >
            {s.addCamera}
          </button>
          <button
            type="button"
            className="button button--secondary button--block"
            onClick={() => gallery.current?.click()}
          >
            {s.addGallery}
          </button>
        </div>
      )}
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        aria-label={t.scan.capture.inputLabel}
        data-testid="scan-add-camera-input"
        onChange={added}
      />
      <input
        ref={gallery}
        type="file"
        accept="image/*"
        multiple
        hidden
        aria-label={t.common.photosOfTheReceipt}
        data-testid="scan-add-gallery-input"
        onChange={added}
      />
      <input
        ref={retake}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        aria-label={t.scan.capture.inputLabel}
        data-testid="scan-retake-input"
        onChange={retaken}
      />
    </section>
  );
}
