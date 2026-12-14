import type { ReviewMarks } from '../../features/scan/compare';
import { t } from '../../i18n';
import { Notice } from '../expenses/fields';

/*
 * The end of the review (`ReviewView`): why the save stopped, the save and start over buttons.
 */

const r = t.scan.review;

interface SaveAreaProps {
  /** True once the person tried to save. */
  attempted: boolean;
  /** True when every field can be saved. */
  ready: boolean;
  failed: boolean;
  /** True when a foreign receipt has no rate to convert with. */
  rateBlocked: boolean;
  busy: boolean;
  /** Set when the save stopped to ask about marks the readers still disagree on. */
  ask: ReviewMarks | null;
  onFixLink: () => void;
  onSaveAnyway: () => void;
  onKeepChecking: () => void;
  onStartOver: () => void;
}

export function SaveArea({
  attempted,
  ready,
  failed,
  rateBlocked,
  busy,
  ask,
  onFixLink,
  onSaveAnyway,
  onKeepChecking,
  onStartOver,
}: SaveAreaProps) {
  return (
    <>
      {attempted && !ready ? (
        <Notice tone="error" role="alert">
          {r.fixErrors}{' '}
          <button
            type="button"
            className="button button--ghost scan-fix-link"
            data-testid="scan-fix-link"
            onClick={onFixLink}
          >
            {r.fixErrorsGo}
          </button>
        </Notice>
      ) : null}
      {failed ? (
        <Notice tone="error" role="alert">
          {r.saveFailed}
        </Notice>
      ) : null}
      {attempted && rateBlocked && ready ? (
        <p role="alert" className="field__error">
          {t.currency.rate.saveBlocked}
        </p>
      ) : null}
      {ask === null ? null : (
        <SaveAsk
          marks={ask}
          busy={busy}
          onSaveAnyway={onSaveAnyway}
          onKeepChecking={onKeepChecking}
        />
      )}
      <p className="field__hint">{r.saveHint}</p>
      <button type="submit" className="button button--block" disabled={busy}>
        {busy ? t.common.saving : r.save}
      </button>
      <button
        type="button"
        className="button button--secondary button--block"
        aria-describedby="scan-start-over-hint"
        onClick={onStartOver}
      >
        {r.startOver}
      </button>
      <p id="scan-start-over-hint" className="field__hint">
        {r.startOverHint}
      </p>
    </>
  );
}

function SaveAsk({
  marks,
  busy,
  onSaveAnyway,
  onKeepChecking,
}: {
  marks: ReviewMarks;
  busy: boolean;
  onSaveAnyway: () => void;
  onKeepChecking: () => void;
}) {
  const c = t.scan.compare.review;
  return (
    <div className="stack" data-testid="compare-save-ask">
      <Notice role="alert">
        {marks.unresolvedLines > 0 ? c.saveAsk(marks.unresolvedLines) : c.saveAskTotals}
      </Notice>
      <button type="button" className="button button--block" disabled={busy} onClick={onSaveAnyway}>
        {c.saveAnyway}
      </button>
      <button
        type="button"
        className="button button--secondary button--block"
        onClick={onKeepChecking}
      >
        {c.keepChecking}
      </button>
    </div>
  );
}
