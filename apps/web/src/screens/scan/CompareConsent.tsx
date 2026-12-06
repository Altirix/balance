import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { Notice } from '../expenses/fields';
import { PrivacyHint } from './PrivacyHint';

interface CompareConsentProps {
  /** Photos that will be sent (already cut to what the server takes). */
  photos: number;
  /** Photos the member has, when the server takes fewer. */
  have: number;
  hosted: boolean;
  onSend: () => void;
  onCancel: () => void;
}

/**
 * The step before the photos go to the server for a compare. It says who reads them (the same
 * words as the capture screen). Nothing is sent until the member taps the button.
 */
export function CompareConsent({ photos, have, hosted, onSend, onCancel }: CompareConsentProps) {
  const c = t.scan.compare.consent;
  return (
    <section aria-labelledby="scan-title" className="scan" data-testid="compare-consent">
      <PageHeader title={c.title} titleId="scan-title" titleFocusable />
      <div className="stack">
        <PrivacyHint path="server" hosted={hosted} testId="compare-privacy" />
        <p>{c.count(photos)}</p>
        {have > photos ? <Notice role="status">{c.fewer(photos)}</Notice> : null}
        <button type="button" className="button button--block" onClick={onSend}>
          {c.send}
        </button>
        <button type="button" className="button button--secondary button--block" onClick={onCancel}>
          {c.cancel}
        </button>
        <p className="field__hint">{c.cancelHint}</p>
      </div>
    </section>
  );
}
