import { useRef, useState } from 'react';
import { PageHeader } from '../../components/PageHeader';
import { browserCamera } from '../../features/scan/camera/browser';
import { piecesToFiles, type CameraPiece } from '../../features/scan/camera/preview';
import type { CameraErrorCode } from '../../features/scan/camera/source';
import {
  useCameraScanner,
  type CameraMode,
  type CapturedPhoto,
  type ScannerView,
  type ScanTarget,
} from '../../features/scan/camera/useCameraScanner';
import { t } from '../../i18n';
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
import type { Capture } from './CaptureView';
import { Notice } from '../../components/Notice';
import { ProgressBar } from '../../components/ProgressBar';
import { focusTitle, maxPhotosOn, useScanScreen, viewerPhotos } from './scan-screen';

/**
 * The guided receipt camera (02 Architecture 13.3): a sweep down the receipt or one photo at a
 * time, then a check of the photos. The photos live in memory only.
 */
export function CameraView({ capture }: { capture: Capture }) {
  const { session, reader } = useScanScreen().flow;
  const onCancel = session.toCapture;
  const { limits, serverMax } = reader;
  const { mode: readerMode, both } = capture.choice;
  const kind: 'device' | 'server' =
    limits !== null && readerMode === 'server' && !both ? 'server' : 'device';
  const max = maxPhotosOn(kind, serverMax);
  const viewer = { kind, photos: (files: File[]) => viewerPhotos(files, new Map(), kind, limits) };
  const onDone = (files: File[]) => {
    capture.setProblem(null);
    capture.onPick(files);
  };
  const onUnavailable = (code: CameraErrorCode) => {
    capture.setProblem(code);
    session.toCapture();
  };
  const c = t.scan.camera;
  const [pieces, setPieces] = useState<readonly CameraPiece[]>([]);
  // 'stopped': the check of the photos after the camera stopped.
  const [view, setView] = useState<'live' | 'review' | 'stopped'>('live');
  const [target, setTarget] = useState<ScanTarget>({ kind: 'pan' });
  const [mode, setMode] = useState<CameraMode>('sweep');
  const [auto, setAuto] = useState(true);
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
    setView('stopped');
  };

  const scanner = useCameraScanner({
    source: browserCamera,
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

  if (view !== 'live') {
    return (
      <CameraReview
        pieces={pieces}
        viewer={viewer}
        max={max}
        notice={view === 'stopped' ? c.review.cameraStopped : null}
        onRead={() => onDone(piecesToFiles(pieces))}
        onMore={() => {
          setTarget({ kind: 'pan' });
          setView('live');
        }}
        onRetake={(index) => {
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

function LiveView(props: LiveViewProps) {
  const { scanner, target, mode, auto, pieces, max } = props;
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
    <section aria-labelledby="scan-title" className="stack scan-camera">
      <PageHeader
        title={t.common.scanWithCamera}
        titleId="scan-title"
        titleRef={focusTitle}
        titleFocusable
        onBack={props.onCancel}
        backLabel={c.back}
      />
      {target.kind === 'pan' ? (
        <ModePicker mode={mode} disabled={phase !== 'ready'} onMode={props.onMode} />
      ) : null}
      {props.notice !== null ? <Notice role="status">{props.notice}</Notice> : null}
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
        <ProgressBar label={c.progressLabel} value={Math.round((scanner.progress ?? 0) * 100)} />
      ) : null}
      <p className="sr-only" role="status" data-testid="camera-event">
        {eventText(scanner.event)}
      </p>
      <CameraControls
        scanner={scanner}
        sweeping={sweeping}
        full={full}
        hasPieces={pieces.length > 0}
        onReview={props.onReview}
      />
      <p className="field__hint">{introText(retaking, sweeping)}</p>
      {!sweeping ? (
        <label className="scan-camera__auto">
          <input type="checkbox" checked={auto} onChange={(e) => props.onAuto(e.target.checked)} />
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
        open={props.showDetails}
        onToggle={props.onToggleDetails}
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
