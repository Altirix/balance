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
  notice: string | null;
  onRead: () => void;
  onMore: () => void;
  onRetake: (index: number) => void;
  onRemove: (index: number) => void;
  onCancel: () => void;
  viewer?: { kind: 'device' | 'server'; photos: (files: File[]) => ViewerPhoto[] };
}

/** The joined preview is for the eye only; the reader reads each photo. */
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
  // Null while it is made, 'none' when it cannot be drawn.
  const [joined, setJoined] = useState<Blob | null | 'none'>(null);
  const joinedUrl = useObjectUrl(joined === 'none' ? null : joined);
  const preview = joined === 'none' ? 'none' : joinedUrl;

  useEffect(() => {
    let cancelled = false;
    setJoined(null);
    const show = (blob: Blob | null) => {
      if (cancelled) return;
      setJoined(blob === null || typeof URL.createObjectURL !== 'function' ? 'none' : blob);
    };
    joinPreview(pieces).then(show, () => show(null));
    return () => {
      cancelled = true;
    };
  }, [pieces]);

  return (
    <section aria-labelledby="scan-title" className="stack scan-camera">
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
        <ReaderViews viewer={viewer} pieces={pieces} />
      ) : null}
      <ol className="scan-photos" data-testid="camera-pieces">
        {pieces.map((piece, i) => (
          <li key={piece.id} className="scan-photo">
            <PieceThumb
              blob={piece.preview}
              className="scan-photo__image"
              alt={t.scan.camera.thumbAlt(i + 1)}
              fallback={
                <span className="scan-photo__number" aria-hidden="true">
                  {i + 1}
                </span>
              }
            />
            <span className="scan-photo__label">{t.scan.stitch.photoLabel(i + 1)}</span>
            <div className="button-row">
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

/** A small picture of a photo, or `fallback` while it has none. */
export function PieceThumb(props: {
  blob: Blob | null;
  alt: string;
  className?: string;
  fallback: ReactNode;
}) {
  const url = useObjectUrl(props.blob);
  if (url === null) return <>{props.fallback}</>;
  return <img className={props.className} src={url} alt={props.alt} />;
}

/** "See what the reader sees", and the Photos sheet with its views once pressed. */
function ReaderViews({
  viewer,
  pieces,
}: {
  viewer: NonNullable<CameraReviewProps['viewer']>;
  pieces: readonly CameraPiece[];
}) {
  // The photo open in the sheet; null while it is closed.
  const [viewing, setViewing] = useState<number | null>(null);
  const photos = useMemo(
    () => (viewing === null ? [] : viewer.photos(piecesToFiles(pieces))),
    [viewer, viewing, pieces],
  );
  return (
    <>
      <button
        type="button"
        className="button button--secondary receipt-viewer-open"
        data-testid="camera-viewer-open"
        onClick={() => setViewing(0)}
      >
        {viewer.kind === 'server' ? t.pictures.viewer.openSent : t.pictures.viewer.open}
      </button>
      {viewing === null || photos.length === 0 ? null : (
        <ReceiptViewer
          photos={photos}
          placements={null}
          lines={[]}
          kind={viewer.kind}
          index={viewing}
          onIndex={setViewing}
          onClose={() => setViewing(null)}
        />
      )}
    </>
  );
}
