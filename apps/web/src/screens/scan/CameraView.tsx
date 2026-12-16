import { trackTravel, CAPTURE_CONFIG } from '@balance/core';
import { useEffect, useRef, useState } from 'react';
import { PageHeader } from '../../components/PageHeader';
import { browserCamera } from '../../features/scan/camera/browser';
import { piecesToFiles, type CameraPiece } from '../../features/scan/camera/preview';
import type { CameraErrorCode, CameraSource } from '../../features/scan/camera/source';
import {
  useCameraScanner,
  type CapturedPhoto,
  type ScanTarget,
} from '../../features/scan/camera/useCameraScanner';
import { t } from '../../i18n';
import { CameraReview } from './CameraReview';
import type { ViewerPhoto } from '../../features/receipt-pictures/viewer';

interface CameraViewProps {
  /** Most photos (`SCAN_MAX_PHOTOS`). */
  max: number;
  /** The stills, in order, for the reader. The view lets go of them after this. */
  onDone: (files: File[]) => void;
  onCancel: () => void;
  /** The camera could not start before any photo: back to the capture view with this reason. */
  onUnavailable: (code: CameraErrorCode) => void;
  /** The camera. Default: the browser camera. Tests give a fake one. */
  source?: CameraSource;
  /** "What the reader sees" before reading: the photos of the viewer for these stills. */
  viewer?: { kind: 'device' | 'server'; photos: (files: File[]) => ViewerPhoto[] };
}

const objectUrl = (blob: Blob | null): string | null =>
  blob !== null && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(blob) : null;
const freeUrl = (url: string | null): void => {
  if (url !== null && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
};

/** The travel from one photo to the next, measured again after a change of the list. */
function linkAdvance(before: CameraPiece | undefined, piece: CameraPiece): number | null {
  if (before?.profile == null || piece.profile === null) return null;
  const match = trackTravel(before.profile, piece.profile, null, CAPTURE_CONFIG);
  return match === null ? null : match.shift / piece.profile.rows;
}

/**
 * The guided receipt camera (02 Architecture 13.3): the live view with the paper outline and the
 * guidance, then a check of the photos with the joined preview and a retake for each. The
 * photos live in memory only, and go to the reader as ordinary photos.
 */
export function CameraView({
  max,
  onDone,
  onCancel,
  onUnavailable,
  source = browserCamera,
  viewer,
}: CameraViewProps) {
  const c = t.scan.camera;
  const [pieces, setPieces] = useState<readonly CameraPiece[]>([]);
  const [view, setView] = useState<'live' | 'review'>('live');
  const [target, setTarget] = useState<ScanTarget>({ kind: 'pan' });
  const [auto, setAuto] = useState(true);
  const [stopped, setStopped] = useState(false);
  const nextId = useRef(1);
  const held = useRef(pieces);
  held.current = pieces;

  // Leaving the screen frees every small picture. The stills go with the component.
  useEffect(
    () => () => {
      for (const p of held.current) freeUrl(p.url);
    },
    [],
  );

  const onPhoto = (photo: CapturedPhoto, at: ScanTarget) => {
    const piece: CameraPiece = {
      id: `c${nextId.current}`,
      ...photo,
      url: objectUrl(photo.preview),
    };
    nextId.current += 1;
    if (at.kind === 'pan') {
      setPieces((list) => [...list, piece]);
      return;
    }
    setPieces((list) => {
      const old = list[at.index];
      freeUrl(old?.url ?? null);
      const next = list.map((p, i) => (i === at.index ? piece : p));
      const after = next[at.index + 1];
      if (after !== undefined) {
        next[at.index + 1] = { ...after, advance: linkAdvance(piece, after) };
      }
      return next;
    });
    setView('review');
  };

  const onError = (code: CameraErrorCode) => {
    if (held.current.length === 0) {
      onUnavailable(code);
      return;
    }
    setStopped(true);
    setView('review');
  };

  const scanner = useCameraScanner({
    source,
    active: view === 'live',
    target,
    profiles: pieces.map((p) => p.profile),
    auto,
    max,
    onPhoto,
    onError,
  });

  // The heading takes focus when the view changes, so a screen reader hears the new view.
  useEffect(() => {
    document.getElementById('scan-title')?.focus();
  }, [view]);

  if (view === 'review') {
    return (
      <CameraReview
        pieces={pieces}
        {...(viewer === undefined ? {} : { viewer })}
        max={max}
        notice={stopped ? c.review.cameraStopped : null}
        onRead={() => onDone(piecesToFiles(pieces))}
        onMore={() => {
          setStopped(false);
          setTarget({ kind: 'pan' });
          setView('live');
        }}
        onRetake={(index) => {
          setStopped(false);
          setTarget({ kind: 'retake', index });
          setView('live');
        }}
        onRemove={(index) => {
          setPieces((list) => {
            freeUrl(list[index]?.url ?? null);
            const next = list.filter((_, i) => i !== index);
            const after = next[index];
            if (after !== undefined) {
              next[index] = {
                ...after,
                advance: index === 0 ? null : linkAdvance(next[index - 1], after),
              };
            }
            return next;
          });
        }}
        onCancel={onCancel}
      />
    );
  }

  const g = scanner.guidance;
  const guidanceText =
    scanner.status === 'paused'
      ? c.paused
      : scanner.status === 'starting' || g === null
        ? c.starting
        : !auto && g === 'hold'
          ? c.manual
          : c.guidance[g];
  const event = scanner.event;
  const eventText =
    event === null
      ? ''
      : event.kind === 'failed'
        ? c.stillFailed
        : event.retake
          ? c.retaken(event.n)
          : c.taken(event.n);
  const retaking = target.kind === 'retake' ? target.index + 1 : null;
  const size = scanner.size;
  const good = g === 'hold' || g === 'pan';
  const full = target.kind === 'pan' && pieces.length >= max;

  return (
    <section aria-labelledby="scan-title" className="scan scan-camera">
      <PageHeader
        title={c.title}
        titleId="scan-title"
        titleFocusable
        onBack={onCancel}
        backLabel={c.back}
      />
      <p className="field__hint">{retaking === null ? c.intro : c.retaking(retaking)}</p>
      <div className="scan-camera__stage" data-flash={scanner.flash ? 'on' : 'off'}>
        <video
          ref={scanner.videoRef}
          className="scan-camera__video"
          aria-label={c.videoLabel}
          data-testid="camera-video"
          autoPlay
          muted
          playsInline
        />
        {size !== null && scanner.outline !== null ? (
          <svg
            className="scan-camera__overlay"
            viewBox={`0 0 ${size.width} ${size.height}`}
            preserveAspectRatio="xMidYMid meet"
            aria-hidden="true"
            focusable="false"
            data-testid="camera-outline"
          >
            <polygon
              className="scan-camera__paper"
              data-state={good ? 'good' : 'fix'}
              points={scanner.outline
                .map((p) => `${(p.x * size.width).toFixed(1)},${(p.y * size.height).toFixed(1)}`)
                .join(' ')}
            />
          </svg>
        ) : null}
      </div>
      <p
        className="scan-camera__guide"
        role="status"
        data-testid="camera-guidance"
        data-code={g ?? ''}
      >
        {guidanceText}
      </p>
      {scanner.progress !== null && target.kind === 'pan' ? (
        <progress
          className="scan-progress"
          aria-label={c.progressLabel}
          max={100}
          value={Math.round(scanner.progress * 100)}
        />
      ) : null}
      <p className="sr-only" role="status" data-testid="camera-event">
        {eventText}
      </p>
      <div className="scan-camera__controls">
        <button
          type="button"
          className="button scan-camera__shutter"
          onClick={scanner.shutter}
          disabled={scanner.status !== 'live' || scanner.busy || full}
        >
          {c.shutter}
        </button>
        {scanner.torch.supported ? (
          <button
            type="button"
            className="button button--secondary"
            aria-pressed={scanner.torch.on}
            onClick={() => scanner.setTorch(!scanner.torch.on)}
          >
            {c.torch}
          </button>
        ) : null}
        <button
          type="button"
          className="button button--secondary"
          onClick={() => setView('review')}
          disabled={pieces.length === 0 || scanner.busy}
        >
          {c.done}
        </button>
      </div>
      <label className="scan-camera__auto">
        <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
        <span>{c.auto}</span>
      </label>
      {pieces.length > 0 ? (
        <ol className="scan-camera__strip" aria-label={c.stripLabel} data-testid="camera-strip">
          {pieces.map((p, i) => (
            <li key={p.id} className="scan-camera__thumb">
              {p.url === null ? (
                <span className="scan-camera__number">{i + 1}</span>
              ) : (
                <img src={p.url} alt={c.thumbAlt(i + 1)} />
              )}
            </li>
          ))}
        </ol>
      ) : null}
      <p className="field__hint" data-testid="camera-count">
        {c.count(pieces.length, max)}
      </p>
    </section>
  );
}
