import { trackTravel, CAPTURE_CONFIG, shortNumber } from '@balance/core';
import { useEffect, useRef, useState } from 'react';
import { PageHeader } from '../../components/PageHeader';
import { useObjectUrl } from '../../components/useObjectUrl';
import { browserCamera } from '../../features/scan/camera/browser';
import { piecesToFiles, type CameraPiece } from '../../features/scan/camera/preview';
import type { CameraErrorCode, CameraSource } from '../../features/scan/camera/source';
import {
  useCameraScanner,
  type CameraDetails,
  type CameraMode,
  type CapturedPhoto,
  type ScannerView,
  type ScanTarget,
} from '../../features/scan/camera/useCameraScanner';
import { t } from '../../i18n';
import { Notice } from '../expenses/fields';
import { CameraReview, PieceThumb } from './CameraReview';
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

/** The travel from one photo to the next, measured again after a change of the list. */
function linkAdvance(before: CameraPiece | undefined, piece: CameraPiece): number | null {
  if (before?.profile == null || piece.profile === null) return null;
  const match = trackTravel(before.profile, piece.profile, null, CAPTURE_CONFIG);
  return match === null ? null : match.shift / piece.profile.rows;
}

/** Length of the ring's circle (radius 16 in a 36 box). */
const RING = 2 * Math.PI * 16;

/**
 * The guided receipt camera (02 Architecture 13.3 and 13.4): a sweep down the receipt (the main
 * way for a long one) or one photo at a time, the live view with the paper outline and the
 * guidance, then a check of the photos with the joined preview and a retake for each. The photos
 * live in memory only, and go to the reader as ordinary photos.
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
  const [mode, setMode] = useState<CameraMode>('sweep');
  const [auto, setAuto] = useState(true);
  const [stopped, setStopped] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const nextId = useRef(1);
  const held = useRef(pieces);
  held.current = pieces;

  const toPiece = (photo: CapturedPhoto): CameraPiece => {
    const piece: CameraPiece = { id: `c${nextId.current}`, ...photo };
    nextId.current += 1;
    return piece;
  };

  const onPhoto = (photo: CapturedPhoto, at: ScanTarget) => {
    const piece = toPiece(photo);
    if (at.kind === 'pan') {
      setPieces((list) => [...list, piece]);
      return;
    }
    setPieces((list) => {
      const next = list.map((p, i) => (i === at.index ? piece : p));
      const after = next[at.index + 1];
      if (after !== undefined) {
        next[at.index + 1] = { ...after, advance: linkAdvance(piece, after) };
      }
      return next;
    });
    setView('review');
  };

  const onSweep = (photos: CapturedPhoto[]) => {
    if (photos.length === 0) {
      setNotice(c.sweep.empty);
      return;
    }
    setNotice(null);
    setPieces((list) => {
      const added = photos.map(toPiece);
      const first = added[0];
      if (first !== undefined && list.length > 0) {
        added[0] = { ...first, advance: linkAdvance(list[list.length - 1], first) };
      }
      return [...list, ...added];
    });
    setView('review');
  };

  const onSlow = () => {
    setMode('photos');
    setNotice(c.sweep.slow);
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
    mode,
    profiles: pieces.map((p) => p.profile),
    auto,
    max,
    onPhoto,
    onSweep,
    onSlow,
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

  const sweeping = mode === 'sweep' && target.kind === 'pan';
  const phase = scanner.sweep.phase;
  const g = scanner.guidance;
  const framingOk = g === null || g === 'hold' || g === 'pan';
  let guidanceText: string;
  if (scanner.status === 'paused') guidanceText = c.paused;
  else if (scanner.status === 'starting' || g === null) guidanceText = c.starting;
  else if (sweeping) {
    if (phase === 'finishing') guidanceText = c.sweep.finishing;
    else if (phase === 'ready') guidanceText = framingOk ? c.sweep.ready : c.guidance[g];
    else if (scanner.sweep.lost) guidanceText = c.sweep.lost;
    else if (scanner.sweep.pace === 'slower') guidanceText = c.sweep.slower;
    else guidanceText = framingOk || g === 'still' ? c.sweep.going : c.guidance[g];
  } else guidanceText = !auto && g === 'hold' ? c.manual : c.guidance[g];
  const code = sweeping
    ? phase === 'recording'
      ? scanner.sweep.lost
        ? 'sweep-lost'
        : `sweep-${scanner.sweep.pace}`
      : `sweep-${phase}`
    : (g ?? '');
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
  const good = sweeping ? framingOk : g === 'hold' || g === 'pan';
  const full = target.kind === 'pan' && pieces.length >= max;
  const last = pieces[pieces.length - 1];
  const ring =
    !sweeping && scanner.ring !== null && scanner.status === 'live' ? scanner.ring : null;

  return (
    <section aria-labelledby="scan-title" className="scan scan-camera">
      <PageHeader
        title={c.title}
        titleId="scan-title"
        titleFocusable
        onBack={onCancel}
        backLabel={c.back}
      />
      {target.kind === 'pan' ? (
        <fieldset className="scan-camera__modes" disabled={phase !== 'ready'}>
          <legend className="scan-camera__modes-label">{c.modeLabel}</legend>
          {(['sweep', 'photos'] as const).map((m) => (
            <label key={m} className="scan-camera__mode">
              <input
                type="radio"
                name="camera-mode"
                value={m}
                checked={mode === m}
                onChange={() => {
                  setMode(m);
                  setNotice(null);
                }}
              />
              <span>{c.modes[m]}</span>
            </label>
          ))}
        </fieldset>
      ) : null}
      <p className="field__hint">
        {retaking !== null ? c.retaking(retaking) : sweeping ? c.modeHint.sweep : c.intro}
      </p>
      {notice !== null ? <Notice role="status">{notice}</Notice> : null}
      {scanner.lowResolution ? (
        <p className="field__hint scan-camera__warn" data-testid="camera-lowres">
          {c.lowResolution}
        </p>
      ) : null}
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
        {ring !== null ? (
          <svg
            className="scan-camera__ring"
            viewBox="0 0 36 36"
            aria-hidden="true"
            focusable="false"
            data-testid="camera-ring"
            data-value={Math.round(ring * 100)}
          >
            <circle className="scan-camera__ring-track" cx="18" cy="18" r="16" />
            <circle
              className="scan-camera__ring-fill"
              cx="18"
              cy="18"
              r="16"
              strokeDasharray={`${(ring * RING).toFixed(2)} ${RING.toFixed(2)}`}
              transform="rotate(-90 18 18)"
            />
          </svg>
        ) : null}
      </div>
      <p
        className="scan-camera__guide"
        role="status"
        data-testid="camera-guidance"
        data-code={code}
      >
        {guidanceText}
      </p>
      {!sweeping && g === 'lost' && last !== undefined ? (
        <figure className="scan-camera__last" data-testid="camera-last">
          <PieceThumb
            piece={last}
            alt={c.thumbAlt(pieces.length)}
            fallback={<span className="scan-camera__number">{pieces.length}</span>}
          />
          <figcaption className="field__hint">{c.lastPiece}</figcaption>
        </figure>
      ) : null}
      {!sweeping && scanner.progress !== null && target.kind === 'pan' ? (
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
        {sweeping ? (
          phase === 'ready' ? (
            <button
              type="button"
              className="button scan-camera__shutter"
              onClick={scanner.startSweep}
              disabled={scanner.status !== 'live' || full}
            >
              {c.sweep.start}
            </button>
          ) : (
            <button
              type="button"
              className="button scan-camera__shutter"
              onClick={scanner.finishSweep}
              disabled={phase !== 'recording'}
            >
              {c.sweep.done}
            </button>
          )
        ) : (
          <button
            type="button"
            className="button scan-camera__shutter"
            onClick={scanner.shutter}
            disabled={scanner.status !== 'live' || scanner.busy || full}
          >
            {c.shutter}
          </button>
        )}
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
        {!sweeping || phase === 'ready' ? (
          <button
            type="button"
            className="button button--secondary"
            onClick={() => setView('review')}
            disabled={pieces.length === 0 || scanner.busy}
          >
            {c.done}
          </button>
        ) : null}
      </div>
      {!sweeping ? (
        <label className="scan-camera__auto">
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
          <span>{c.auto}</span>
        </label>
      ) : null}
      {sweeping && phase !== 'ready' ? (
        <>
          <ol
            className="scan-camera__strip"
            aria-label={c.sweep.stripLabel}
            data-testid="camera-sweep-strip"
          >
            {scanner.sweep.previews.map((p, i) => (
              <li key={p.id} className="scan-camera__thumb">
                <BlobThumb blob={p.preview} alt={c.sweep.pieceAlt(i + 1)} />
              </li>
            ))}
          </ol>
          <p className="field__hint" data-testid="camera-sweep-kept">
            {c.sweep.kept(scanner.sweep.kept)}
          </p>
        </>
      ) : pieces.length > 0 ? (
        <ol className="scan-camera__strip" aria-label={c.stripLabel} data-testid="camera-strip">
          {pieces.map((p, i) => (
            <li
              key={p.id}
              className="scan-camera__thumb"
              data-placed={p.placedByReading === true ? 'reading' : 'camera'}
            >
              <PieceThumb
                piece={p}
                alt={
                  p.placedByReading === true
                    ? `${c.thumbAlt(i + 1)}. ${c.placedByReading}`
                    : c.thumbAlt(i + 1)
                }
                fallback={<span className="scan-camera__number">{i + 1}</span>}
              />
            </li>
          ))}
        </ol>
      ) : null}
      <p className="field__hint" data-testid="camera-count">
        {c.count(pieces.length, max)}
      </p>
      <DetailsPanel
        open={showDetails}
        onToggle={() => setShowDetails((v) => !v)}
        details={scanner.details}
        numbers={scanner.numbers}
      />
    </section>
  );
}

/** A small picture from a blob. */
function BlobThumb({ blob, alt }: { blob: Blob; alt: string }) {
  const url = useObjectUrl(blob);
  return url === null ? null : <img src={url} alt={alt} />;
}

function detailValue(value: CameraDetails[keyof CameraDetails]): string | null {
  if (value === null) return null;
  if (typeof value === 'number') return shortNumber(value);
  if (typeof value === 'string') return value === '' ? null : value;
  return `${shortNumber(value[0])} to ${shortNumber(value[1])}`;
}

/**
 * "Details": the live numbers of the camera, off by default. Nothing here leaves the device but
 * by "Copy numbers", which copies a short text of number ranges to the clipboard.
 */
function DetailsPanel(props: {
  open: boolean;
  onToggle: () => void;
  details: CameraDetails | null;
  numbers: ScannerView['numbers'];
}) {
  const d = t.scan.camera.details;
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const copy = () => {
    const text = props.numbers();
    const clip = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    if (clip === undefined || typeof clip.writeText !== 'function') {
      setCopied('no');
      return;
    }
    clip.writeText(text).then(
      () => setCopied('yes'),
      () => setCopied('no'),
    );
  };
  const rows =
    props.details === null
      ? []
      : (Object.keys(d.labels) as (keyof typeof d.labels)[]).flatMap((k) => {
          const v = detailValue((props.details as CameraDetails)[k]);
          return v === null ? [] : [[k, v] as const];
        });
  return (
    <div className="scan-camera__details">
      <button
        type="button"
        className="button button--secondary"
        aria-expanded={props.open}
        aria-controls="camera-details"
        onClick={props.onToggle}
      >
        {d.toggle}
      </button>
      {props.open ? (
        <div id="camera-details" data-testid="camera-details">
          <p className="field__hint">{d.intro}</p>
          {rows.length === 0 ? (
            <p className="field__hint">{d.none}</p>
          ) : (
            <dl className="scan-camera__numbers">
              {rows.map(([k, v]) => (
                <div key={k} className="scan-camera__number-row">
                  <dt>{d.labels[k]}</dt>
                  <dd data-testid={`camera-number-${k}`}>{v}</dd>
                </div>
              ))}
            </dl>
          )}
          <button type="button" className="button button--secondary" onClick={copy}>
            {d.copy}
          </button>
          <p className="sr-only" role="status">
            {copied === 'yes' ? d.copied : copied === 'no' ? d.copyFailed : ''}
          </p>
          {copied !== null ? (
            <p className="field__hint" aria-hidden="true">
              {copied === 'yes' ? d.copied : d.copyFailed}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
