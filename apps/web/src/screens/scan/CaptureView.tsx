import { useRef, type ChangeEvent } from 'react';
import type { ScanProviderId } from '@balance/schema';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { readerDownloadMb, type ReaderState } from '../../features/scan/ocr/reader-state';
import type { CameraErrorCode } from '../../features/scan/camera/source';
import { Notice, Switch } from '../expenses/fields';
import { PrivacyHint } from './PrivacyHint';

/** Which reader the member chose. */
export type ScanMode = 'device' | 'server';

/** The guided camera entry. */
export interface CameraEntry {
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
  /** "Read both ways and compare": off by default. Shown only when the server scan is on. */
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
  const bothWays = serverAvailable && both;
  // Reading both ways starts on this device.
  const active: ScanMode = serverAvailable && !bothWays ? mode : 'device';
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
        title={c.title}
        titleId="scan-title"
        titleFocusable
        backTo="/group/add"
        backLabel={c.back}
      />
      <div className="stack">
        <p>{c.intro}</p>
        {note === null ? null : <Notice role="status">{note}</Notice>}
        {serverAvailable ? (
          <fieldset className="fieldset">
            <legend className="fieldset__legend">{c.modeLegend}</legend>
            <div className="scan-choices">
              <label className="scan-choice">
                <input
                  type="radio"
                  className="scan-choice__input"
                  name="scan-mode"
                  disabled={bothWays}
                  checked={active === 'device'}
                  onChange={() => onModeChange('device')}
                />
                <span className="scan-choice__title">{c.modeDevice}</span>{' '}
                <span className="scan-choice__hint">{c.modeDeviceHint}</span>
              </label>
              <label className="scan-choice">
                <input
                  type="radio"
                  className="scan-choice__input"
                  name="scan-mode"
                  disabled={bothWays}
                  checked={active === 'server'}
                  onChange={() => onModeChange('server')}
                />
                <span className="scan-choice__title">{c.modeServer}</span>{' '}
                <span className="scan-choice__hint">
                  {hosted ? c.modeServerHintHosted : c.modeServerHint}
                </span>
              </label>
            </div>
          </fieldset>
        ) : null}
        {blocked ? (
          <Notice role="status">{c.readerOffline}</Notice>
        ) : (
          <>
            {several && cameraEntry.problem !== null ? (
              <Notice role="alert">
                {cameraEntry.problem === 'refused'
                  ? c.cameraRefused
                  : cameraEntry.problem === 'missing'
                    ? c.cameraMissing
                    : c.cameraFailed}
              </Notice>
            ) : null}
            {several && cameraEntry.available ? (
              <>
                <button
                  type="button"
                  className="button button--block"
                  onClick={cameraEntry.onOpen}
                  data-testid="scan-camera-guided"
                >
                  {c.camera}
                </button>
                <p className="field__hint">
                  {active === 'device' ? c.cameraHint : c.cameraHintServer}
                </p>
              </>
            ) : null}
            {several && !cameraEntry.available && cameraEntry.problem === null ? (
              <p className="field__hint" data-testid="scan-camera-missing">
                {c.cameraMissing}
              </p>
            ) : null}
            <button
              type="button"
              className="button button--block"
              onClick={() => camera.current?.click()}
            >
              {c.take}
            </button>
            <button
              type="button"
              className="button button--secondary button--block"
              onClick={() => gallery.current?.click()}
              data-testid="scan-choose"
            >
              {t.scan.pdf.choose}
            </button>
            <p className="field__hint" data-testid="scan-pdf-hint">
              {t.scan.pdf.chooseHint}
            </p>
          </>
        )}
        {serverAvailable && onBothChange !== undefined ? (
          <Switch
            label={t.scan.compare.bothWays.label}
            hint={hosted ? t.scan.compare.bothWays.hintHosted : t.scan.compare.bothWays.hint}
            checked={both}
            onChange={onBothChange}
          />
        ) : null}
        <PrivacyHint path={active} hosted={hosted} />
        {blocked ? null : (
          <p className="field__hint" data-testid="scan-stitch-tip">
            {active === 'device'
              ? `${c.longReceipt} ${t.scan.stitch.tip}`
              : manyOnServer
                ? t.scan.stitch.serverMany(serverMaxPhotos)
                : t.scan.stitch.serverOne}
          </p>
        )}
        {active === 'device' && !blocked ? (
          <p className="field__hint" data-testid="scan-reader-state">
            {reader === 'ready'
              ? c.readerReady
              : reader === 'missing'
                ? c.readerDownload(readerDownloadMb())
                : reader === 'unsupported'
                  ? c.readerUnsupported
                  : c.readerChecking}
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
          aria-label={several ? c.inputLabelMany : c.inputLabel}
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
