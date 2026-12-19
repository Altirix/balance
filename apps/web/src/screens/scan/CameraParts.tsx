import { useState } from 'react';
import { shortNumber } from '@balance/receipt-reader';
import { useObjectUrl } from '../../components/useObjectUrl';
import type { CameraPiece } from '../../features/scan/camera/preview';
import type {
  CameraDetails,
  CameraMode,
  ScannerView,
} from '../../features/scan/camera/useCameraScanner';
import { t } from '../../i18n';
import { PieceThumb } from './CameraReview';

/*
 * Parts of the live receipt camera (`CameraView`): the mode choice, the stage with the paper
 * outline, the buttons, the strip of photos and the details panel.
 */

const c = t.scan.camera;

/** Length of the ring's circle (radius 16 in a 36 box). */
const RING = 2 * Math.PI * 16;

/** Sweep or one photo at a time. Locked while a sweep runs. */
export function ModePicker({
  mode,
  disabled,
  onMode,
}: {
  mode: CameraMode;
  disabled: boolean;
  onMode: (mode: CameraMode) => void;
}) {
  return (
    <fieldset className="scan-camera__modes" disabled={disabled}>
      <legend className="scan-camera__modes-label">{c.modeLabel}</legend>
      {(['sweep', 'photos'] as const).map((m) => (
        <label key={m} className="scan-camera__mode">
          <input
            type="radio"
            name="camera-mode"
            value={m}
            checked={mode === m}
            onChange={() => onMode(m)}
          />
          <span>{c.modes[m]}</span>
        </label>
      ))}
    </fieldset>
  );
}

/** The live video, the paper outline over it, and the ring of the automatic photo. */
export function CameraStage({
  scanner,
  good,
  ring,
}: {
  scanner: ScannerView;
  /** True when the outline shows the paper as well placed. */
  good: boolean;
  ring: number | null;
}) {
  const { size, outline } = scanner;
  return (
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
      {size !== null && outline !== null ? (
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
            points={outline
              .map((p) => `${(p.x * size.width).toFixed(1)},${(p.y * size.height).toFixed(1)}`)
              .join(' ')}
          />
        </svg>
      ) : null}
      {ring !== null ? <Ring value={ring} /> : null}
    </div>
  );
}

function Ring({ value }: { value: number }) {
  return (
    <svg
      className="scan-camera__ring"
      viewBox="0 0 36 36"
      aria-hidden="true"
      focusable="false"
      data-testid="camera-ring"
      data-value={Math.round(value * 100)}
    >
      <circle className="scan-camera__ring-track" cx="18" cy="18" r="16" />
      <circle
        className="scan-camera__ring-fill"
        cx="18"
        cy="18"
        r="16"
        strokeDasharray={`${(value * RING).toFixed(2)} ${RING.toFixed(2)}`}
        transform="rotate(-90 18 18)"
      />
    </svg>
  );
}

/** The shutter (or start and done of a sweep), the torch, and "Done". */
export function CameraControls({
  scanner,
  sweeping,
  full,
  hasPieces,
  onReview,
}: {
  scanner: ScannerView;
  sweeping: boolean;
  /** True when no more photos fit. */
  full: boolean;
  hasPieces: boolean;
  onReview: () => void;
}) {
  const phase = scanner.sweep.phase;
  return (
    <div className="scan-camera__controls">
      {sweeping ? (
        <SweepButton
          phase={phase}
          off={scanner.status !== 'live' || full}
          onStart={scanner.startSweep}
          onFinish={scanner.finishSweep}
        />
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
          onClick={onReview}
          disabled={!hasPieces || scanner.busy}
        >
          {t.common.done}
        </button>
      ) : null}
    </div>
  );
}

/** Start a sweep, or Done while one runs. `off`: no start (no live camera, or no room). */
function SweepButton(props: {
  phase: ScannerView['sweep']['phase'];
  off: boolean;
  onStart: () => void;
  onFinish: () => void;
}) {
  const { phase } = props;
  if (phase === 'ready') {
    return (
      <button
        type="button"
        className="button scan-camera__shutter"
        onClick={props.onStart}
        disabled={props.off}
      >
        {c.sweep.start}
      </button>
    );
  }
  return (
    <button
      type="button"
      className="button scan-camera__shutter"
      onClick={props.onFinish}
      disabled={phase !== 'recording'}
    >
      {t.common.done}
    </button>
  );
}

/** The frames held by a running sweep. */
export function SweepStrip({ sweep }: { sweep: ScannerView['sweep'] }) {
  return (
    <>
      <ol
        className="scan-camera__strip"
        aria-label={c.sweep.stripLabel}
        data-testid="camera-sweep-strip"
      >
        {sweep.previews.map((p, i) => (
          <li key={p.id} className="scan-camera__thumb">
            <BlobThumb blob={p.preview} alt={c.sweep.pieceAlt(i + 1)} />
          </li>
        ))}
      </ol>
      <p className="field__hint" data-testid="camera-sweep-kept">
        {c.sweep.kept(sweep.kept)}
      </p>
    </>
  );
}

/** The photos taken so far. */
export function PieceStrip({ pieces }: { pieces: readonly CameraPiece[] }) {
  if (pieces.length === 0) return null;
  return (
    <ol className="scan-camera__strip" aria-label={c.stripLabel} data-testid="camera-strip">
      {pieces.map((p, i) => {
        const byReading = p.placedByReading === true;
        return (
          <li
            key={p.id}
            className="scan-camera__thumb"
            data-placed={byReading ? 'reading' : 'camera'}
          >
            <PieceThumb
              piece={p}
              alt={byReading ? `${c.thumbAlt(i + 1)}. ${c.placedByReading}` : c.thumbAlt(i + 1)}
              fallback={<span className="scan-camera__number">{i + 1}</span>}
            />
          </li>
        );
      })}
    </ol>
  );
}

/** The last photo, shown while the camera has lost the paper, to find the place again. */
export function LastPiece({ piece, n }: { piece: CameraPiece; n: number }) {
  return (
    <figure className="scan-camera__last" data-testid="camera-last">
      <PieceThumb
        piece={piece}
        alt={c.thumbAlt(n)}
        fallback={<span className="scan-camera__number">{n}</span>}
      />
      <figcaption className="field__hint">{c.lastPiece}</figcaption>
    </figure>
  );
}

/** A small picture from a blob. */
function BlobThumb({ blob, alt }: { blob: Blob; alt: string }) {
  const url = useObjectUrl(blob);
  return url === null ? null : <img src={url} alt={alt} />;
}

function detailValue(value: CameraDetails[keyof CameraDetails]): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number') return shortNumber(value);
  if (typeof value === 'string') return value === '' ? null : value;
  return `${shortNumber(value[0])} to ${shortNumber(value[1])}`;
}

function copiedText(copied: 'yes' | 'no' | null): string {
  const d = c.details;
  if (copied === null) return '';
  return copied === 'yes' ? d.copied : d.copyFailed;
}

/**
 * "Details": the live numbers of the camera, off by default. Nothing here leaves the device but
 * by "Copy numbers", which copies a short text of number ranges to the clipboard.
 */
export function DetailsPanel(props: {
  open: boolean;
  onToggle: () => void;
  details: CameraDetails | null;
  numbers: ScannerView['numbers'];
}) {
  const d = c.details;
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
  const details = props.details;
  const rows =
    details === null
      ? []
      : Object.keys(d.labels)
          .filter((k): k is keyof typeof d.labels => Object.hasOwn(d.labels, k))
          .flatMap((k) => {
            const v = detailValue(details[k]);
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
            {copiedText(copied)}
          </p>
          {copied !== null ? (
            <p className="field__hint" aria-hidden="true">
              {copiedText(copied)}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
