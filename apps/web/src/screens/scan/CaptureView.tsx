import { useRef, type ChangeEvent } from 'react';
import type { ScanProviderId } from '@balance/schema';
import { PageHeader } from '../../components/PageHeader';
import { Segments } from '../../components/Segments';
import { t } from '../../i18n';
import { readerDownloadMb, type ReaderState } from '../../features/scan/ocr/device';
import type { CameraErrorCode } from '../../features/scan/camera/source';
import { Notice } from '../../components/Notice';

/** Which reader the member chose. */
export type ScanMode = 'device' | 'server';

/** The guided camera entry. */
interface CameraEntry {
  /** False when this browser cannot open the camera from a page. */
  available: boolean;
  /** Why the camera did not start last time, or null. */
  problem: CameraErrorCode | null;
  onOpen: () => void;
}

interface CaptureViewProps {
  camera: CameraEntry;
  /** True when the server scan is on and this device is online: then the member can choose. */
  serverAvailable: boolean;
  /** Who reads a photo on the server. `anthropic`: the photos go on to a third party. */
  provider?: ScanProviderId | undefined;
  /** Photos of one receipt that the server reads in one scan. 1 or absent: one photo. */
  serverMaxPhotos?: number;
  mode: ScanMode;
  onModeChange: (mode: ScanMode) => void;
  reader: ReaderState;
  online: boolean;
  /** One photo from the camera, or one or more from the gallery. */
  onPick: (files: File[]) => void;
  onByHand: () => void;
  /**
   * Both readers on: read on this device, then ask, then the server, then compare. Off by
   * default. Only when the server scan is on.
   */
  both?: boolean;
  onBothChange?: (both: boolean) => void;
  /** A short line under the intro, for example why the server reader is not offered. */
  note?: string | null;
}

/** First view: take or choose a photo of the receipt, or enter the items by hand. */
export function CaptureView({
  camera: cameraEntry,
  serverAvailable,
  provider,
  serverMaxPhotos = 1,
  mode,
  onModeChange,
  reader,
  online,
  onPick,
  onByHand,
  both = false,
  onBothChange,
  note = null,
}: CaptureViewProps) {
  const c = t.scan.capture;
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const { bothWays, active, deviceOn, serverOn } = readersOn(serverAvailable, both, mode);
  const toggle = (reader: ScanMode) => {
    const on = reader === 'device' ? deviceOn : serverOn;
    const other: ScanMode = reader === 'device' ? 'server' : 'device';
    if (on && bothWays) {
      onBothChange?.(false);
      onModeChange(other);
    } else if (!on) {
      onBothChange?.(true);
    }
  };
  const hosted = provider === 'anthropic';
  // Reading on the server takes several photos when the server says so.
  const manyOnServer = active === 'server' && serverMaxPhotos > 1;
  const several = active === 'device' || manyOnServer;
  // On this device with no reader and no connection, a photo cannot be read.
  const blocked = active === 'device' && reader === 'missing' && !online;

  const picked = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    // The same photo can be picked twice in a row.
    event.target.value = '';
    if (files.length > 0) onPick(files);
  };

  return (
    <section aria-labelledby="scan-title" className="scan">
      <PageHeader
        title={t.common.scanReceipt}
        titleId="scan-title"
        titleFocusable
        backTo="/group/add"
        backLabel={c.back}
      />
      <div className="stack">
        <p>{c.intro}</p>
        {note === null ? null : <Notice role="status">{note}</Notice>}
        {serverAvailable ? (
          <div data-testid="scan-mode">
            <p className="field__label" aria-hidden="true">
              {c.modeLegend}
            </p>
            <Segments<ScanMode>
              label={c.modeLegend}
              options={['device', 'server']}
              value={[
                ...(deviceOn ? ['device' as const] : []),
                ...(serverOn ? ['server' as const] : []),
              ]}
              name={(mode) => (mode === 'device' ? t.common.onDeviceOcr : t.common.externalLlm)}
              onChange={toggle}
            />
          </div>
        ) : null}
        <p className="field__hint" data-testid="scan-privacy">
          {privacyHint(bothWays, active, hosted)}
        </p>
        {blocked ? (
          <Notice role="status">{c.readerOffline}</Notice>
        ) : (
          <PickButtons
            several={several}
            camera={cameraEntry}
            onTake={() => camera.current?.click()}
            onChoose={() => gallery.current?.click()}
          />
        )}
        {blocked ? null : (
          <p className="field__hint" data-testid="scan-stitch-tip">
            {stitchTip(active, manyOnServer, serverMaxPhotos)}
          </p>
        )}
        {active === 'device' && !blocked ? (
          <p className="field__hint" data-testid="scan-reader-state">
            {readerText(reader)}
          </p>
        ) : null}
        <input
          ref={camera}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          aria-label={c.inputLabel}
          data-testid="scan-camera-input"
          onChange={picked}
        />
        <input
          ref={gallery}
          type="file"
          accept="image/*,application/pdf"
          multiple={several}
          hidden
          aria-label={several ? t.common.photosOfTheReceipt : c.inputLabel}
          data-testid="scan-file-input"
          onChange={picked}
        />
      </div>
      <div className="stack scan__alt">
        <button type="button" className="button button--secondary button--block" onClick={onByHand}>
          {c.byHand}
        </button>
      </div>
    </section>
  );
}

const capture = t.scan.capture;

/** Which readers are on. Never none: the last one on stays on when it is pressed. */
function readersOn(serverAvailable: boolean, both: boolean, mode: ScanMode) {
  const bothWays = serverAvailable && both;
  // Reading both ways starts on this device.
  const active: ScanMode = serverAvailable && !bothWays ? mode : 'device';
  return {
    bothWays,
    active,
    deviceOn: bothWays || active === 'device',
    serverOn: bothWays || active === 'server',
  };
}

/** Where the photos go, for the readers that are on. */
function privacyHint(bothWays: boolean, active: ScanMode, hosted: boolean): string {
  if (bothWays) return hosted ? capture.modeBothHintHosted : capture.modeBothHint;
  if (active === 'device') return capture.modeDeviceHint;
  return hosted ? capture.modeServerHintHosted : capture.modeServerHint;
}

function stitchTip(active: ScanMode, manyOnServer: boolean, serverMaxPhotos: number): string {
  if (active === 'device') return `${capture.longReceipt} ${t.scan.stitch.tip}`;
  return manyOnServer ? t.scan.stitch.serverMany(serverMaxPhotos) : t.scan.stitch.serverOne;
}

function readerText(reader: ReaderState): string {
  if (reader === 'ready') return capture.readerReady;
  if (reader === 'missing') return capture.readerDownload(readerDownloadMb());
  return reader === 'unsupported' ? capture.readerUnsupported : capture.readerChecking;
}

function cameraProblemText(problem: CameraErrorCode): string {
  if (problem === 'refused') return capture.cameraRefused;
  return problem === 'missing' ? capture.cameraMissing : capture.cameraFailed;
}

interface PickButtonsProps {
  /** True when a receipt can take several photos: the guided camera is offered then. */
  several: boolean;
  camera: CameraEntry;
  onTake: () => void;
  onChoose: () => void;
}

/** The guided camera, one photo, or photos and PDFs from the device. */
function PickButtons({ several, camera, onTake, onChoose }: PickButtonsProps) {
  const c = capture;
  return (
    <>
      {several && camera.problem !== null ? (
        <Notice role="alert">{cameraProblemText(camera.problem)}</Notice>
      ) : null}
      {several && camera.available ? (
        <>
          <button
            type="button"
            className="button button--block"
            onClick={camera.onOpen}
            data-testid="scan-camera-guided"
          >
            {t.common.scanWithCamera}
          </button>
          <p className="field__hint">{c.cameraHint}</p>
        </>
      ) : null}
      {several && !camera.available && camera.problem === null ? (
        <p className="field__hint" data-testid="scan-camera-missing">
          {c.cameraMissing}
        </p>
      ) : null}
      <button type="button" className="button button--block" onClick={onTake}>
        {c.take}
      </button>
      <button
        type="button"
        className="button button--secondary button--block"
        onClick={onChoose}
        data-testid="scan-choose"
      >
        {t.scan.pdf.choose}
      </button>
      <p className="field__hint" data-testid="scan-pdf-hint">
        {t.scan.pdf.chooseHint}
      </p>
    </>
  );
}
