import { useEffect, useMemo, useState } from 'react';
import { PageHeader } from '../../components/PageHeader';
import { joinPreview, piecesToFiles, type CameraPiece } from '../../features/scan/camera/preview';
import type { ViewerPhoto } from '../../features/receipt-pictures/viewer';
import { ReceiptViewer } from '../receipt-pictures/ReceiptViewer';
import { t } from '../../i18n';
import { Notice } from '../expenses/fields';

interface CameraReviewProps {
  pieces: readonly CameraPiece[];
  max: number;
  /** Why the camera stopped, or null. */
  notice: string | null;
  onRead: () => void;
  onMore: () => void;
  onRetake: (index: number) => void;
  onRemove: (index: number) => void;
  onCancel: () => void;
  /** "What the reader sees" before reading. Absent: no viewer. */
  viewer?: { kind: 'device' | 'server'; photos: (files: File[]) => ViewerPhoto[] };
}

/**
 * The photos of the receipt camera before they are read: the joined preview, and each photo with
 * a retake and a remove. The preview is for the eye only; the reader reads each photo.
 */
export function CameraReview({
  pieces,
  max,
  notice,
  onRead,
  onMore,
  onRetake,
  onRemove,
  onCancel,
  viewer,
}: CameraReviewProps) {
  const r = t.scan.camera.review;
  const [preview, setPreview] = useState<string | null | 'none'>(null);
  const [viewing, setViewing] = useState(false);
  const viewerPhotos = useMemo(
    () => (viewer === undefined || !viewing ? [] : viewer.photos(piecesToFiles(pieces))),
    [viewer, viewing, pieces],
  );

  // The joined preview, made again when the photos change, and freed when it is replaced.
  useEffect(() => {
    let cancelled = false;
    let url: string | null = null;
    setPreview(null);
    void joinPreview(pieces).then((blob) => {
      if (cancelled) return;
      if (blob === null || typeof URL.createObjectURL !== 'function') {
        setPreview('none');
        return;
      }
      url = URL.createObjectURL(blob);
      setPreview(url);
    });
    return () => {
      cancelled = true;
      if (url !== null && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
    };
  }, [pieces]);

  return (
    <section aria-labelledby="scan-title" className="scan scan-camera">
      <PageHeader
        title={r.title}
        titleId="scan-title"
        titleFocusable
        onBack={onCancel}
        backLabel={r.cancel}
      />
      <p className="field__hint">{r.intro}</p>
      {notice !== null ? <Notice role="alert">{notice}</Notice> : null}
      {preview === 'none' ? (
        <p className="field__hint">{r.previewNone}</p>
      ) : preview !== null ? (
        <div className="scan-camera__joined">
          <img src={preview} alt={r.previewAlt} data-testid="camera-joined" />
        </div>
      ) : null}
      {viewer !== undefined && pieces.length > 0 ? (
        <button
          type="button"
          className="button button--secondary receipt-viewer-open"
          data-testid="camera-viewer-open"
          onClick={() => setViewing(true)}
        >
          {viewer.kind === 'server' ? t.pictures.viewer.openSent : t.pictures.viewer.open}
        </button>
      ) : null}
      {viewing && viewer !== undefined && viewerPhotos.length > 0 ? (
        <ReceiptViewer
          photos={viewerPhotos}
          placements={null}
          lines={[]}
          kind={viewer.kind}
          onClose={() => setViewing(false)}
        />
      ) : null}
      <ol className="scan-photos" data-testid="camera-pieces">
        {pieces.map((piece, i) => (
          <li key={piece.id} className="scan-photo">
            {piece.url === null ? (
              <span className="scan-photo__number" aria-hidden="true">
                {i + 1}
              </span>
            ) : (
              <img
                className="scan-photo__image"
                src={piece.url}
                alt={t.scan.camera.thumbAlt(i + 1)}
              />
            )}
            <span className="scan-photo__label">{t.scan.stitch.photoLabel(i + 1)}</span>
            <div className="scan-photo__actions">
              <button
                type="button"
                className="button button--secondary"
                onClick={() => onRetake(i)}
              >
                {r.retake(i + 1)}
              </button>
              <button type="button" className="button button--danger" onClick={() => onRemove(i)}>
                {r.remove(i + 1)}
              </button>
            </div>
          </li>
        ))}
      </ol>
      <div className="stack">
        <button
          type="button"
          className="button button--block"
          onClick={onRead}
          disabled={pieces.length === 0}
        >
          {r.read}
        </button>
        {pieces.length < max ? (
          <button type="button" className="button button--secondary button--block" onClick={onMore}>
            {r.more}
          </button>
        ) : null}
        <button type="button" className="button button--secondary button--block" onClick={onCancel}>
          {r.cancel}
        </button>
      </div>
    </section>
  );
}
