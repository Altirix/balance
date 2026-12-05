import { useRef, type ChangeEvent } from 'react';
import { t } from '../../i18n';
import { readerDownloadMb, type ReaderState } from '../../features/scan/ocr/reader-state';
import { Notice } from '../expenses/fields';

/** Which reader the member chose. */
export type ScanMode = 'device' | 'server';

interface CaptureViewProps {
  /** True when the server scan is on and this device is online: then the member can choose. */
  serverAvailable: boolean;
  mode: ScanMode;
  onModeChange: (mode: ScanMode) => void;
  reader: ReaderState;
  online: boolean;
  /** One photo from the camera, or one or more from the gallery. */
  onPick: (files: File[]) => void;
  onByHand: () => void;
  onBack: () => void;
}

/** First view: take or choose a photo of the receipt, or enter the items by hand. */
export function CaptureView({
  serverAvailable,
  mode,
  onModeChange,
  reader,
  online,
  onPick,
  onByHand,
  onBack,
}: CaptureViewProps) {
  const c = t.scan.capture;
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const active: ScanMode = serverAvailable ? mode : 'device';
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
      <div className="screen-top">
        <button
          type="button"
          className="button button--secondary screen-top__back"
          aria-label={c.back}
          onClick={onBack}
        >
          {'‹'}
        </button>
        <h1 id="scan-title" tabIndex={-1}>
          {c.title}
        </h1>
      </div>
      <div className="stack">
        <p>{c.intro}</p>
        {serverAvailable ? (
          <fieldset className="fieldset">
            <legend className="fieldset__legend">{c.modeLegend}</legend>
            <div className="scan-choices">
              <label className="scan-choice">
                <input
                  type="radio"
                  className="scan-choice__input"
                  name="scan-mode"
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
                  checked={active === 'server'}
                  onChange={() => onModeChange('server')}
                />
                <span className="scan-choice__title">{c.modeServer}</span>{' '}
                <span className="scan-choice__hint">{c.modeServerHint}</span>
              </label>
            </div>
          </fieldset>
        ) : null}
        {blocked ? (
          <Notice role="status">{c.readerOffline}</Notice>
        ) : (
          <>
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
            >
              {c.choose}
            </button>
          </>
        )}
        <p className="field__hint">{active === 'device' ? c.privacyDevice : c.privacy}</p>
        {blocked ? null : (
          <p className="field__hint" data-testid="scan-stitch-tip">
            {active === 'device'
              ? `${c.longReceipt} ${t.scan.stitch.tip}`
              : t.scan.stitch.serverOne}
          </p>
        )}
        {active === 'device' && !blocked ? (
          <p className="field__hint" data-testid="scan-reader-state">
            {reader === 'ready'
              ? c.readerReady
              : reader === 'missing'
                ? c.readerDownload(readerDownloadMb())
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
          accept="image/*"
          multiple={active === 'device'}
          hidden
          aria-label={active === 'device' ? c.inputLabelMany : c.inputLabel}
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
