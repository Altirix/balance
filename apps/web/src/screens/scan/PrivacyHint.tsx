import { t } from '../../i18n';

/**
 * Where the photos go when they are sent to the server reader, for the consent step of a compare.
 * The capture screen says the same under its reader choice.
 */
export function PrivacyHint({
  hosted,
  testId = 'scan-privacy',
}: {
  hosted: boolean;
  testId?: string;
}) {
  const c = t.scan.capture;
  return (
    <p className="field__hint" data-testid={testId}>
      {hosted ? c.privacyHosted : c.privacy}
    </p>
  );
}
