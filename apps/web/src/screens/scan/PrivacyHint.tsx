import { t } from '../../i18n';

/**
 * Where the photos go, in words, for each reader and provider. The capture screen and the
 * consent step of a compare share it, so the wording before a server scan is the same everywhere.
 */
export function PrivacyHint({
  path,
  hosted,
  testId = 'scan-privacy',
}: {
  path: 'device' | 'server';
  hosted: boolean;
  testId?: string;
}) {
  const c = t.scan.capture;
  return (
    <p className="field__hint" data-testid={testId}>
      {path === 'device' ? c.privacyDevice : hosted ? c.privacyHosted : c.privacy}
    </p>
  );
}
