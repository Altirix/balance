import { useEffect, useRef, useState } from 'react';
import { PageHeader } from '../../components/PageHeader';
import { browserCamera } from '../../features/scan/camera/browser';
import { piecesToFiles, type CameraPiece } from '../../features/scan/camera/preview';
import type { CameraErrorCode, CameraSource } from '../../features/scan/camera/source';
import {
  useCameraScanner,
  type CameraMode,
  type CapturedPhoto,
  type ScannerView,
  type ScanTarget,
} from '../../features/scan/camera/useCameraScanner';
import { t } from '../../i18n';
import { Notice } from '../expenses/fields';
import { CameraReview } from './CameraReview';
import {
  CameraControls,
  CameraStage,
  DetailsPanel,
  LastPiece,
  ModePicker,
  PieceStrip,
  SweepStrip,
} from './CameraParts';
import {
  appendPieces,
  eventText,
  framingOk,
  guidanceCode,
  guidanceText,
  removePiece,
  replacePiece,
} from './camera-text';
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

/**
 * The guided receipt camera (02 Architecture 13.3): a sweep down the receipt (the main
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
    setPieces((list) => replacePiece(list, at.index, piece));
    setView('review');
  };

  const onSweep = (photos: CapturedPhoto[]) => {
    if (photos.length === 0) {
      setNotice(c.sweep.empty);
      return;
    }
    setNotice(null);
    setPieces((list) => appendPieces(list, photos.map(toPiece)));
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
          setPieces((list) => removePiece(list, index));
        }}
        onCancel={onCancel}
      />
    );
  }

  return (
    <LiveView
      scanner={scanner}
      target={target}
      mode={mode}
      auto={auto}
      pieces={pieces}
      max={max}
      notice={notice}
      showDetails={showDetails}
      onCancel={onCancel}
      onMode={(m) => {
        setMode(m);
        setNotice(null);
      }}
      onAuto={setAuto}
      onReview={() => setView('review')}
      onToggleDetails={() => setShowDetails((v) => !v)}
    />
  );
}

interface LiveViewProps {
  scanner: ScannerView;
  target: ScanTarget;
  mode: CameraMode;
  auto: boolean;
  pieces: readonly CameraPiece[];
  max: number;
  notice: string | null;
  showDetails: boolean;
  onCancel: () => void;
  onMode: (mode: CameraMode) => void;
  onAuto: (auto: boolean) => void;
  onReview: () => void;
  onToggleDetails: () => void;
}

/** The live camera: the video with the guidance, the buttons and the photos so far. */
function LiveView({
  scanner,
  target,
  mode,
  auto,
  pieces,
  max,
  notice,
  showDetails,
  onCancel,
  onMode,
  onAuto,
  onReview,
  onToggleDetails,
}: LiveViewProps) {
  const c = t.scan.camera;
  const sweeping = mode === 'sweep' && target.kind === 'pan';
  const phase = scanner.sweep.phase;
  const g = scanner.guidance;
  const retaking = target.kind === 'retake' ? target.index + 1 : null;
  const good = sweeping ? framingOk(g) : g === 'hold' || g === 'pan';
  const full = target.kind === 'pan' && pieces.length >= max;
  const last = pieces[pieces.length - 1];
  const ring = sweeping || scanner.status !== 'live' ? null : scanner.ring;
  const showProgress = !sweeping && scanner.progress !== null && target.kind === 'pan';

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
        <ModePicker mode={mode} disabled={phase !== 'ready'} onMode={onMode} />
      ) : null}
      <p className="field__hint">{introText(retaking, sweeping)}</p>
      {notice !== null ? <Notice role="status">{notice}</Notice> : null}
      {scanner.lowResolution ? (
        <p className="field__hint scan-camera__warn" data-testid="camera-lowres">
          {c.lowResolution}
        </p>
      ) : null}
      <CameraStage scanner={scanner} good={good} ring={ring} />
      <p
        className="scan-camera__guide"
        role="status"
        data-testid="camera-guidance"
        data-code={guidanceCode(scanner, sweeping)}
      >
        {guidanceText(scanner, sweeping, auto)}
      </p>
      {!sweeping && g === 'lost' && last !== undefined ? (
        <LastPiece piece={last} n={pieces.length} />
      ) : null}
      {showProgress ? (
        <progress
          className="scan-progress"
          aria-label={c.progressLabel}
          max={100}
          value={Math.round((scanner.progress ?? 0) * 100)}
        />
      ) : null}
      <p className="sr-only" role="status" data-testid="camera-event">
        {eventText(scanner.event)}
      </p>
      <CameraControls
        scanner={scanner}
        sweeping={sweeping}
        full={full}
        hasPieces={pieces.length > 0}
        onReview={onReview}
      />
      {!sweeping ? (
        <label className="scan-camera__auto">
          <input type="checkbox" checked={auto} onChange={(e) => onAuto(e.target.checked)} />
          <span>{c.auto}</span>
        </label>
      ) : null}
      {sweeping && phase !== 'ready' ? (
        <SweepStrip sweep={scanner.sweep} />
      ) : (
        <PieceStrip pieces={pieces} />
      )}
      <p className="field__hint" data-testid="camera-count">
        {c.count(pieces.length, max)}
      </p>
      <DetailsPanel
        open={showDetails}
        onToggle={onToggleDetails}
        details={scanner.details}
        numbers={scanner.numbers}
      />
    </section>
  );
}

function introText(retaking: number | null, sweeping: boolean): string {
  const c = t.scan.camera;
  if (retaking !== null) return c.retaking(retaking);
  return sweeping ? c.modeHint.sweep : c.intro;
}
