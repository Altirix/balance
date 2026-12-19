import { useRef, type ChangeEvent } from 'react';
import { PageHeader } from '../../components/PageHeader';
import { Segments } from '../../components/Segments';
import { t } from '../../i18n';
import {
  readerDownloadMb,
  useReaderDownload,
  type ReaderState,
} from '../../features/scan/ocr/device';
import { ActionRow, Rows } from '../../components/Card';
import { CameraIcon, FileIcon, PencilIcon, ScanIcon } from '../../components/icons';
import type { CameraErrorCode } from '../../features/scan/camera/source';
import { Notice } from '../../components/Notice';
import { ProgressBar } from '../../components/ProgressBar';
import { focusTitle } from './scan-screen';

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
  /** Where the server sends the photos on to (`sentToOf`). Null: the server reads them. */
  sentTo?: string | null;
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
  sentTo = null,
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
    <section aria-labelledby="scan-title" className="scan scan--start">
      <PageHeader title={t.common.scanReceipt} plainTitle backTo="/group/add" backLabel={c.back} />
      <h1 id="scan-title" className="scan__title" tabIndex={-1} ref={focusTitle}>
        {c.title}
      </h1>
      <p className="scan__lead">
        {c.intro} <span data-testid="scan-privacy">{privacyHint(bothWays, active, sentTo)}</span>
      </p>
      <div className="stack">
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
        {blocked ? (
          <Notice role="status">{c.readerOffline}</Notice>
        ) : (
          <PickRows
            several={several}
            camera={cameraEntry}
            onTake={() => camera.current?.click()}
            onChoose={() => gallery.current?.click()}
          />
        )}
        {blocked ? null : (
          <p className="scan__tip" data-testid="scan-stitch-tip">
            {stitchTip(active, manyOnServer, serverMaxPhotos)}
          </p>
        )}
        {active === 'device' && !blocked ? <ReaderLine reader={reader} online={online} /> : null}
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
      <div className="form-actions">
        <button type="button" className="button button--secondary button--block" onClick={onByHand}>
          <PencilIcon className="icon" />
          {c.byHand}
        </button>
      </div>
    </section>
  );
}

/**
 * Whether the reader is on this device. While it is missing it comes now, with a bar: "Reader 13
 * of 21 MB" (board ScanReceipt).
 */
function ReaderLine({ reader, online }: { reader: ReaderState; online: boolean }) {
  const download = useReaderDownload(reader, online);
  const state = download.done ? 'ready' : reader;
  if (download.share !== null && state === 'missing') {
    const total = readerDownloadMb();
    const done = Math.floor(download.share * total);
    return (
      <div className="scan__reader" data-testid="scan-reader-state">
        <ProgressBar
          label={capture.readerProgress(done, total)}
          value={Math.round(download.share * 100)}
          size="thin"
          className="scan__reader-bar"
        />
        <span role="status">{capture.readerProgress(done, total)}</span>
      </div>
    );
  }
  return (
    <p className="scan__tip" data-testid="scan-reader-state">
      {readerText(state)}
    </p>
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
function privacyHint(bothWays: boolean, active: ScanMode, sentTo: string | null): string {
  if (bothWays) return sentTo !== null ? capture.modeBothHintHosted(sentTo) : capture.modeBothHint;
  if (active === 'device') return capture.modeDeviceHint;
  return sentTo !== null ? capture.modeServerHintHosted(sentTo) : capture.modeServerHint;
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

interface PickRowsProps {
  /** True when a receipt can take several photos: the guided camera is offered then. */
  several: boolean;
  camera: CameraEntry;
  onTake: () => void;
  onChoose: () => void;
}

/**
 * The ways to scan, as rows of one card (board ScanReceipt): the guided camera, one photo, or
 * photos and PDFs from the device. The first row's tile is filled.
 */
function PickRows({ several, camera, onTake, onChoose }: PickRowsProps) {
  const c = capture;
  const guided = several && camera.available;
  return (
    <>
      {several && camera.problem !== null ? (
        <Notice role="alert">{cameraProblemText(camera.problem)}</Notice>
      ) : null}
      {several && !camera.available && camera.problem === null ? (
        <p className="scan__tip" data-testid="scan-camera-missing">
          {c.cameraMissing}
        </p>
      ) : null}
      <div className="split-card">
        <Rows>
          {guided ? (
            <li>
              <ActionRow
                label={t.common.scanWithCamera}
                name={t.common.scanWithCamera}
                sub={c.cameraHint}
                Icon={ScanIcon}
                tile="primary"
                onClick={camera.onOpen}
              />
            </li>
          ) : null}
          <li>
            <ActionRow
              label={c.take}
              name={c.take}
              {...(several ? { sub: c.takeSub } : {})}
              Icon={CameraIcon}
              tile={guided ? 'plain' : 'primary'}
              onClick={onTake}
            />
          </li>
          <li>
            <ActionRow
              label={t.scan.pdf.choose}
              name={t.scan.pdf.choose}
              sub={t.scan.pdf.chooseHint}
              Icon={FileIcon}
              tile="plain"
              onClick={onChoose}
            />
          </li>
        </Rows>
      </div>
    </>
  );
}
