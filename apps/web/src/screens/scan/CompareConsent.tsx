import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { PrivacyHint } from './PrivacyHint';
import { Notice } from '../../components/Notice';
import { focusTitle } from './scan-screen';

interface CompareConsentProps {
  /** Photos that will be sent (already cut to what the server takes). */
  photos: number;
  /** Photos the member has, when the server takes fewer. */
  have: number;
  sentTo: string | null;
  onSend: () => void;
  onCancel: () => void;
}

/**
 * The step before the photos go to the server for a compare. It says who reads them (the same
 * words as the capture screen). Nothing is sent until the member taps the button.
 */
export function CompareConsent({ photos, have, sentTo, onSend, onCancel }: CompareConsentProps) {
  const c = t.scan.compare.consent;
  return (
    <section aria-labelledby="scan-title" className="scan" data-testid="compare-consent">
      <PageHeader title={c.title} titleId="scan-title" titleRef={focusTitle} titleFocusable />
      <div className="stack">
        <PrivacyHint sentTo={sentTo} testId="compare-privacy" />
        <p>{c.count(photos)}</p>
        {have > photos ? <Notice role="status">{c.fewer(photos)}</Notice> : null}
        <button type="button" className="button button--block" onClick={onSend}>
          {c.send}
        </button>
        <button type="button" className="button button--secondary button--block" onClick={onCancel}>
          {t.common.notNow}
        </button>
        <p className="field__hint">{c.cancelHint}</p>
      </div>
    </section>
  );
}
