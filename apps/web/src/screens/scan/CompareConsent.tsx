import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { Notice } from '../../components/Notice';
import { focusTitle } from './scan-screen';

/** Before the photos go to the server for a compare: nothing is sent until the member taps. */
export function CompareConsent(props: {
  /** Photos that will be sent (already cut to what the server takes), and the member has. */
  photos: number;
  have: number;
  sentTo: string | null;
  onSend: () => void;
  onCancel: () => void;
}) {
  const { photos, have, sentTo } = props;
  const c = t.scan.compare.consent;
  return (
    <section aria-labelledby="scan-title" className="stack" data-testid="compare-consent">
      <PageHeader title={c.title} titleId="scan-title" titleRef={focusTitle} titleFocusable />
      <div className="stack">
        <p className="field__hint" data-testid="compare-privacy">
          {sentTo !== null ? t.scan.capture.privacyHosted(sentTo) : t.scan.capture.privacy}
        </p>
        <p>{c.count(photos)}</p>
        {have > photos ? <Notice role="status">{c.fewer(photos)}</Notice> : null}
        <button type="button" className="button button--block" onClick={props.onSend}>
          {c.send}
        </button>
        <button
          type="button"
          className="button button--secondary button--block"
          onClick={props.onCancel}
        >
          {t.common.notNow}
        </button>
        <p className="field__hint">{c.cancelHint}</p>
      </div>
    </section>
  );
}
