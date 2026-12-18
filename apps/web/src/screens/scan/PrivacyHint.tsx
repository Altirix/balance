import { t } from '../../i18n';

/**
 * Where the photos go when they are sent to the server reader, for the consent step of a compare.
 * The capture screen says the same under its reader choice.
 */
export function PrivacyHint({
  sentTo,
  testId = 'scan-privacy',
}: {
  /** Where the server sends the photos on to (`sentToOf`), or null. */
  sentTo: string | null;
  testId?: string;
}) {
  const c = t.scan.capture;
  return (
    <p className="field__hint" data-testid={testId}>
      {sentTo !== null ? c.privacyHosted(sentTo) : c.privacy}
    </p>
  );
}
