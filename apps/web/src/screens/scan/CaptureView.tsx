import { onFilesPicked } from '../../components/take-files';
import { useRef, type Dispatch, type SetStateAction } from 'react';
import { browserCamera } from '../../features/scan/camera/browser';
import { PageHeader } from '../../components/PageHeader';
import { Segments } from '../../components/Segments';
import { t } from '../../i18n';
import {
  readerDownloadMb,
  useReaderDownload,
  type ReaderState,
} from '../../features/scan/ocr/device';
import { ActionRow, PlainRows } from '../../components/Card';
import { CameraIcon, FileIcon, PencilIcon, ScanIcon } from '../../components/icons';
import type { CameraErrorCode } from '../../features/scan/camera/source';
import { Notice } from '../../components/Notice';
import { ProgressBar } from '../../components/ProgressBar';
import { DropArea } from '../../components/DropArea';
import { useTakeReceiptFiles } from '../../features/data-file';
import { useWide } from '../../features/layout/wide';
import { focusTitle, useScanScreen } from './scan-screen';

const c = t.scan.capture;

export type ScanMode = 'device' | 'server';

/** The reader the capture screen reads with, and whether both read to compare. */
export interface CaptureChoice {
  mode: ScanMode;
  both: boolean;
}

/** What the capture screen and the camera share with the flow. */
export interface Capture {
  choice: CaptureChoice;
  setChoice: Dispatch<SetStateAction<CaptureChoice>>;
  /** Why the guided camera could not start, shown above the photo inputs. */
  problem: CameraErrorCode | null;
  setProblem: (problem: CameraErrorCode | null) => void;
  onPick: (files: File[]) => void;
  /** Checked once when the screen opens. */
  reader: ReaderState;
}

interface CameraEntry {
  available: boolean;
  problem: CameraErrorCode | null;
  onOpen: () => void;
}

/** First view: take or choose a photo of the receipt, or enter the items by hand. */
export function CaptureView({ capture }: { capture: Capture }) {
  const { session, reader: server, online } = useScanScreen().flow;
  const { choice, setChoice, onPick, reader } = capture;
  const serverAvailable = server.limits !== null;
  const { sentTo, serverMax: serverMaxPhotos } = server;
  const cameraEntry: CameraEntry = {
    available: browserCamera.available(),
    problem: capture.problem,
    onOpen: () => {
      capture.setProblem(null);
      session.openCamera();
    },
  };
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const { bothWays, active, deviceOn, serverOn } = readersOn(serverAvailable, choice);
  const toggle = (pressed: ScanMode) => {
    const on = pressed === 'device' ? deviceOn : serverOn;
    const other: ScanMode = pressed === 'device' ? 'server' : 'device';
    if (on && bothWays) setChoice({ mode: other, both: false });
    else if (!on) setChoice((now) => ({ ...now, both: true }));
  };
  const manyOnServer = active === 'server' && serverMaxPhotos > 1;
  const several = active === 'device' || manyOnServer;
  const blocked = active === 'device' && reader === 'missing' && !online;

  const wide = useWide();
  useTakeReceiptFiles((files) => onPick(several ? files : files.slice(0, 1)), !blocked);
  const picked = onFilesPicked(onPick);

  return (
    <section aria-labelledby="scan-title" className="scan-start">
      <PageHeader title={t.common.scanReceipt} plainTitle backTo="/group/add" backLabel={c.back} />
      <h1 id="scan-title" className="scan__title" tabIndex={-1} ref={focusTitle}>
        {c.title}
      </h1>
      <p className="scan__lead">
        {wide ? null : `${c.intro} `}
        <span data-testid="scan-privacy">{privacyHint(bothWays, active, sentTo)}</span>
      </p>
      <div className="stack">
        {server.note === null ? null : <Notice role="status">{server.note}</Notice>}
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
            wide={wide}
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
        <button
          type="button"
          className="button button--secondary button--block"
          onClick={session.byHand}
        >
          <PencilIcon className="icon" />
          {c.byHand}
        </button>
      </div>
    </section>
  );
}

/** While the reader is missing it comes now, with a bar (board ScanReceipt). */
function ReaderLine({ reader, online }: { reader: ReaderState; online: boolean }) {
  const download = useReaderDownload(reader, online);
  const state = download.done ? 'ready' : reader;
  if (download.share !== null && state === 'missing') {
    const total = readerDownloadMb();
    const done = Math.floor(download.share * total);
    return (
      <div className="text-meta scan__reader" data-testid="scan-reader-state">
        <ProgressBar
          label={c.readerProgress(done, total)}
          value={Math.round(download.share * 100)}
          size="thin"
          className="scan__reader-bar"
        />
        <span role="status">{c.readerProgress(done, total)}</span>
      </div>
    );
  }
  return (
    <p className="scan__tip" data-testid="scan-reader-state">
      {readerText(state)}
    </p>
  );
}

/** Never none: the last one on stays on when it is pressed. Both ways starts on this device. */
function readersOn(serverAvailable: boolean, { mode, both }: CaptureChoice) {
  const bothWays = serverAvailable && both;
  const active: ScanMode = serverAvailable && !bothWays ? mode : 'device';
  return {
    bothWays,
    active,
    deviceOn: bothWays || active === 'device',
    serverOn: bothWays || active === 'server',
  };
}

function privacyHint(bothWays: boolean, active: ScanMode, sentTo: string | null): string {
  if (bothWays) return sentTo !== null ? c.modeBothHintHosted(sentTo) : c.modeBothHint;
  if (active === 'device') return c.modeDeviceHint;
  return sentTo !== null ? c.modeServerHintHosted(sentTo) : c.modeServerHint;
}

function stitchTip(active: ScanMode, manyOnServer: boolean, serverMaxPhotos: number): string {
  if (active === 'device') return `${c.longReceipt} ${t.scan.stitch.tip}`;
  return manyOnServer ? t.scan.stitch.serverMany(serverMaxPhotos) : t.scan.stitch.serverOne;
}

function readerText(reader: ReaderState): string {
  if (reader === 'ready') return c.readerReady;
  if (reader === 'missing') return c.readerDownload(readerDownloadMb());
  return reader === 'unsupported' ? c.readerUnsupported : c.readerChecking;
}

function cameraProblemText(problem: CameraErrorCode): string {
  if (problem === 'refused') return c.cameraRefused;
  return problem === 'missing' ? c.cameraMissing : c.cameraFailed;
}

interface PickRowsProps {
  /** On a computer files are dropped, pasted or chosen in one area; no Take a photo. */
  wide: boolean;
  /** The guided camera is offered only then. */
  several: boolean;
  camera: CameraEntry;
  onTake: () => void;
  onChoose: () => void;
}

/** "Ctrl+V", or "⌘V" on a Mac. */
const pasteKeys = () => (/Mac/.test(navigator.userAgent) ? '⌘V' : 'Ctrl+V');

/** The ways to scan as rows of one card (board ScanReceipt); the first row's tile is filled. */
function PickRows({ wide, several, camera, onTake, onChoose }: PickRowsProps) {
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
      {wide ? (
        <DropArea
          Icon={FileIcon}
          title={c.dropTitle}
          sub={c.dropPaste(pasteKeys())}
          button={c.dropChoose}
          onChoose={onChoose}
        />
      ) : null}
      {wide && !guided ? null : (
        <PlainRows>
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
          {wide ? null : (
            <>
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
            </>
          )}
        </PlainRows>
      )}
    </>
  );
}
