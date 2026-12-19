import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import type { ScanFailure } from '../../features/scan/failure';
import { retryText } from '../../features/scan/retry-text';
import { focusTitle } from './scan-screen';

interface FailureViewProps {
  failure: ScanFailure;
  onTryAgain: () => void;
  onByHand: () => void;
  onBack: () => void;
  /** Set after an on-device failure when the server scan is on and the photo is in memory. */
  onServer?: (() => void) | undefined;
  /** Where the server sends the photo on to: say so by the button. */
  sentTo?: string | null;
}

/** Message of one failure: what happened, and why it ends well (usually "by hand"). */
function failureText(failure: ScanFailure): { title: string; body: string } {
  const f = t.scan.failure;
  switch (failure.kind) {
    case 'quota':
      return {
        title: f.quota.title,
        body: f.quota.body(failure.limit, retryText(failure.retryAfterSeconds)),
      };
    case 'busy':
      return { title: f.busy.title, body: f.busy.body(retryText(failure.retryAfterSeconds)) };
    default:
      return f[failure.kind];
  }
}

/** A try with the same server cannot help for these, so only "by hand" shows. */
const NO_RETRY: readonly ScanFailure['kind'][] = [
  'quota',
  'offline',
  'unavailable',
  'reader_offline',
  'reader_unavailable',
];

/** A refused or failed scan: a clear message with the way forward. */
export function FailureView({
  failure,
  onTryAgain,
  onByHand,
  onBack,
  onServer,
  sentTo = null,
}: FailureViewProps) {
  const f = t.scan.failure;
  const text = failureText(failure);
  return (
    <section aria-labelledby="scan-title" className="scan">
      <PageHeader title={text.title} titleId="scan-title" titleRef={focusTitle} titleFocusable />
      <div className="stack">
        <p role="alert" className="notice scan-failure" data-failure={failure.kind}>
          {text.body}
        </p>
        <button type="button" className="button button--block" onClick={onByHand}>
          {f.byHand}
        </button>
        {onServer === undefined ? null : (
          <>
            <button
              type="button"
              className="button button--secondary button--block"
              onClick={onServer}
            >
              {f.tryServer}
            </button>
            <p className="field__hint" data-testid="scan-server-hint">
              {sentTo !== null ? f.tryServerHintHosted(sentTo) : f.tryServerHint}
            </p>
          </>
        )}
        {NO_RETRY.includes(failure.kind) ? null : (
          <button
            type="button"
            className="button button--secondary button--block"
            onClick={onTryAgain}
          >
            {f.tryAgain}
          </button>
        )}
        <button type="button" className="button button--secondary button--block" onClick={onBack}>
          {f.back}
        </button>
      </div>
    </section>
  );
}
