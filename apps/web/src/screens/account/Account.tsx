import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PageHeader } from '../../components/PageHeader';
import { useAccountsAvailable } from '../../features/instance';
import { pendingClaim } from '../../features/account/pending';
import { passkeysSupported } from '../../features/account/passkey';
import { signedIn } from '../../features/account/session';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { RecoveryCodeView } from './RecoveryCodeView';
import { SignedIn } from './SignedIn';
import { SignedOut } from './SignedOut';

/**
 * `/account` (D51): one account per person, with no email and no password. It works without a
 * group, so a pairing link opens it on a new device.
 */
export function Account() {
  const a = t.account;
  const navigate = useNavigate();
  const available = useAccountsAvailable();
  const isSignedIn = signedIn.use();
  const claim = pendingClaim.use();
  const session = useGroupSession();
  const [code, setCode] = useState<string | null>(null);

  function body() {
    if (code !== null) return <RecoveryCodeView code={code} onDone={() => setCode(null)} />;
    if (isSignedIn) return <SignedIn onCode={setCode} />;
    if (!available) return <p className="notice notice--info">{a.unavailable}</p>;
    if (!passkeysSupported()) return <p className="notice notice--warning">{a.unsupported}</p>;
    return <SignedOut onCode={setCode} />;
  }

  const claimTo = session.status === 'ready' ? '/more/members' : '/who';
  return (
    <section aria-labelledby="screen-title" className="stack account">
      <PageHeader title={a.title} onBack={() => void navigate(-1)} backLabel={a.back} />
      {isSignedIn && claim !== null && code === null ? (
        <Link className="button" to={claimTo} state={{ change: true }}>
          {a.toClaim}
        </Link>
      ) : null}
      {body()}
    </section>
  );
}
