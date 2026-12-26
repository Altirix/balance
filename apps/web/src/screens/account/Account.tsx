import { useState } from 'react';
import type { SsoResult } from '@balance/schema';
import { Link, useLocation, useNavigate } from '../../app/router';
import { Notice } from '../../components/Notice';
import { PageHeader } from '../../components/PageHeader';
import { Toast, useToast } from '../../components/Toast';
import {
  codeInLink,
  finishSso,
  offerDeviceCode,
  offerPairCode,
  passkeysSupported,
  ssoResultIn,
  claimPair,
} from '../../features/account/account';
import { signedIn } from '../../features/account/session';
import { pendingClaim, takePendingApprove } from '../../features/account/pending';
import { useAccountsAvailable, useSso } from '../../features/instance';
import { useAsyncEffect } from '../../components/useTask';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { ApproveDevice, ScanCode, ShowCode } from './Codes';
import { RecoveryCodeView, useStep, type AccountView } from './parts';
import { RecoverForm, SignedOut } from './SignedOut';
import { SignedIn } from './SignedIn';

const HOME: AccountView = { kind: 'home' };

/** The SSO results that are no problem (D57). `no_account`: the person chooses what comes next. */
const SSO_FINE = new Set<SsoResult>(['signed_in', 'created', 'linked', 'no_account']);

const c = t.common;
const TITLES = {
  home: c.yourAccount,
  scan: c.scanACode,
  recover: c.useYourRecoveryCode,
  approve: c.addADevice,
};

/**
 * `/account` (D52): one account per person, no email, no password, no group needed. A new device
 * signs in by scanning a signed-in device's code, or by showing its own for one to approve.
 */
export function Account() {
  const a = t.account;
  const navigate = useNavigate();
  const available = useAccountsAvailable();
  const sso = useSso();
  const isSignedIn = signedIn.use();
  const claim = pendingClaim.use();
  const session = useGroupSession();
  const [code, setCode] = useState<string | null>(null);
  // A view belongs to the side it was opened on: signing in or out goes back home.
  const [opened, setOpened] = useState({ view: HOME, signedIn: isSignedIn });
  const view = opened.signedIn === isSignedIn ? opened.view : HOME;
  const toast = useToast();
  const { run, alert } = useStep(a.pairExpired);
  const location = useLocation();
  // Back from the SSO provider (D57): `?sso=<result>`. Read once, then taken out of the address.
  const [ssoReturn] = useState<SsoResult | null>(() => ssoResultIn(location.search));
  useAsyncEffect(async () => {
    if (ssoReturn === null) return;
    try {
      await finishSso(ssoReturn);
    } finally {
      await navigate('/account', { replace: true });
    }
  }, []);

  // "No account here yet" offers the ways in on this view: it goes once the person took one.
  const tookAWay = isSignedIn || view.kind !== 'home';
  const answer = ssoReturn === 'no_account' && tookAWay ? null : ssoReturn;

  // An approve link opens nothing by itself (Fable review, A3): its code waits until the person
  // picks Add a device › Scan a code, and then stands for the scan.
  function go(next: AccountView) {
    toast.clear();
    const linked = next.kind === 'scan' && isSignedIn ? takePendingApprove() : null;
    const opens: AccountView = linked === null ? next : { kind: 'approve', code: linked };
    setOpened({ view: opens, signedIn: isSignedIn });
  }

  // Signed out, a pairing code signs in; signed in, a device code asks first.
  function scanned(text: string): boolean {
    const found = codeInLink(isSignedIn ? 'approve' : 'pair', text);
    if (found === null) return false;
    if (isSignedIn) {
      go({ kind: 'approve', code: found });
    } else {
      go(HOME);
      run(() => claimPair(found));
    }
    return true;
  }

  function body() {
    const d = a.device;
    if (code !== null) return <RecoveryCodeView code={code} onDone={() => setCode(null)} />;
    if (!available) return <p className="notice notice--info">{a.unavailable}</p>;
    if (!isSignedIn && sso === null && !passkeysSupported() && view.kind === 'home') {
      return <Notice tone="warning">{a.unsupported}</Notice>;
    }
    switch (view.kind) {
      case 'scan':
        return <ScanCode onLink={scanned} onShowInstead={() => go({ kind: 'show' })} />;
      case 'show':
        return (
          <ShowCode
            make={isSignedIn ? offerPairCode : offerDeviceCode}
            title={isSignedIn ? d.titleSignedIn : d.titleSignedOut}
            hint={isSignedIn ? d.showPairHint : d.showDeviceHint}
            switchLabel={isSignedIn ? d.scanOtherInstead : d.scanInstead}
            onSwitch={() => go({ kind: 'scan' })}
          />
        );
      case 'approve': {
        const done = (message: string | null) => {
          go(HOME);
          if (message !== null) toast.show(message);
        };
        return <ApproveDevice code={view.code} onDone={done} />;
      }
      case 'recover':
        return <RecoverForm onCode={setCode} />;
      default:
        return isSignedIn ? (
          <SignedIn onCode={setCode} onView={go} />
        ) : (
          <SignedOut onCode={setCode} onView={go} returned={ssoReturn !== null} />
        );
    }
  }

  const back = view.kind === 'home' || code !== null;
  return (
    <section aria-labelledby="screen-title" className="stack account">
      <PageHeader
        title={view.kind === 'show' ? (isSignedIn ? c.addADevice : c.signIn) : TITLES[view.kind]}
        onBack={() => {
          if (back) navigate(-1).catch(reportError);
          else go(HOME);
        }}
        backWithin={!back}
        backLabel={t.common.back}
      />
      {alert}
      {answer === null || code !== null ? null : (
        <Notice tone={SSO_FINE.has(answer) ? 'info' : 'error'} role="status">
          {a.sso.results[answer](sso?.name ?? a.sso.section)}
        </Notice>
      )}
      {isSignedIn && claim !== null && code === null ? (
        <Link
          className="button"
          to={session.status === 'ready' ? '/more/members' : '/who'}
          state={{ change: true }}
        >
          {a.toClaim}
        </Link>
      ) : null}
      {body()}
      <Toast message={toast.message} onDone={toast.clear} />
    </section>
  );
}
