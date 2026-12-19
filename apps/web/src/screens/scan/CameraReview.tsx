import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useObjectUrl } from '../../components/useObjectUrl';
import { PageHeader } from '../../components/PageHeader';
import { joinPreview, piecesToFiles, type CameraPiece } from '../../features/scan/camera/preview';
import type { ViewerPhoto } from '../../features/receipt-pictures/viewer';
import { ReceiptViewer } from '../receipt-pictures/ReceiptViewer';
import { t } from '../../i18n';
import { Notice } from '../../components/Notice';
import { focusTitle } from './scan-screen';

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
  // The joined preview: null while it is made, 'none' when it cannot be drawn.
  const [joined, setJoined] = useState<Blob | null | 'none'>(null);
  const joinedUrl = useObjectUrl(joined === 'none' ? null : joined);
  const preview = joined === 'none' ? 'none' : joinedUrl;
  const [viewing, setViewing] = useState(false);
  const viewerPhotos = useMemo(
    () => (viewer === undefined || !viewing ? [] : viewer.photos(piecesToFiles(pieces))),
    [viewer, viewing, pieces],
  );

  // The joined preview, made again when the photos change. Its URL is freed when it is replaced.
  useEffect(() => {
    let cancelled = false;
    setJoined(null);
    const show = (blob: Blob | null) => {
      if (cancelled) return;
      setJoined(blob === null || typeof URL.createObjectURL !== 'function' ? 'none' : blob);
    };
    // A preview that fails to draw says so, as one that cannot be drawn.
    joinPreview(pieces).then(show, () => show(null));
    return () => {
      cancelled = true;
    };
  }, [pieces]);

  return (
    <section aria-labelledby="scan-title" className="scan scan-camera">
      <PageHeader
        title={r.title}
        titleId="scan-title"
        titleRef={focusTitle}
        titleFocusable
        onBack={onCancel}
        backLabel={t.common.cancel}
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
            <PieceThumb
              piece={piece}
              className="scan-photo__image"
              alt={t.scan.camera.thumbAlt(i + 1)}
              fallback={
                <span className="scan-photo__number" aria-hidden="true">
                  {i + 1}
                </span>
              }
            />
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
          {t.common.cancel}
        </button>
      </div>
    </section>
  );
}

/** The small picture of one camera photo, or `fallback` while it has none. */
export function PieceThumb(props: {
  piece: CameraPiece;
  alt: string;
  className?: string;
  fallback: ReactNode;
}) {
  const url = useObjectUrl(props.piece.preview);
  if (url === null) return <>{props.fallback}</>;
  return <img className={props.className} src={url} alt={props.alt} />;
}
