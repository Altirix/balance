import { useRef, type ChangeEvent } from 'react';
import { t } from '../../i18n';
import { Notice } from '../expenses/fields';

interface CaptureViewProps {
  /** True when the scan is on and this device is online. Else only "by hand" shows. */
  canScan: boolean;
  onPick: (file: File) => void;
  onByHand: () => void;
  onBack: () => void;
}

/** First view: take or choose a photo of the receipt, or enter the items by hand. */
export function CaptureView({ canScan, onPick, onByHand, onBack }: CaptureViewProps) {
  const c = t.scan.capture;
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);

  const picked = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // The same photo can be picked twice in a row.
    event.target.value = '';
    if (file !== undefined) onPick(file);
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
      {canScan ? (
        <div className="stack">
          <p>{c.intro}</p>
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
          <p className="field__hint">{c.privacy}</p>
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
            hidden
            aria-label={c.inputLabel}
            data-testid="scan-file-input"
            onChange={picked}
          />
        </div>
      ) : (
        <div className="stack">
          <Notice>{c.unavailable}</Notice>
        </div>
      )}
      <div className="stack scan__alt">
        <button type="button" className="button button--secondary button--block" onClick={onByHand}>
          {c.byHand}
        </button>
      </div>
    </section>
  );
}
