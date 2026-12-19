import { useState } from 'react';
import type { SsoResult } from '@balance/schema';
import { Link, useLocation, useNavigate } from '../../app/router';
import { Notice } from '../../components/Notice';
import { finishSso, ssoResultIn } from '../../features/account/sso';
import { PageHeader } from '../../components/PageHeader';
import { Toast, useToast } from '../../components/Toast';
import {
  codeInLink,
  offerDeviceCode,
  offerPairCode,
  passkeysSupported,
} from '../../features/account/account';
import { signedIn } from '../../features/account/session';
import { pendingClaim, takePendingApprove } from '../../features/account/pending';
import { useAccountsAvailable, useSso } from '../../features/instance';
import { useAsyncEffect } from '../../features/layout/task';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { ApproveDevice, ScanCode, ShowCode } from './Codes';
import { RecoveryCodeView, useStep, type AccountView } from './parts';
import { RecoverForm, SignedOut, redeemPairCode } from './SignedOut';
import { SignedIn } from './SignedIn';

const HOME: AccountView = { kind: 'home' };

/** The SSO results that worked (D57); the others are problems. */
const SSO_WORKED = new Set<SsoResult>(['signed_in', 'created', 'linked']);

/** The title of each view; `show` depends on the side. */
function titleOf(view: AccountView, isSignedIn: boolean): string {
  const c = t.common;
  const titles: Record<AccountView['kind'], string> = {
    home: c.yourAccount,
    scan: c.scanACode,
    show: isSignedIn ? c.addADevice : c.signIn,
    recover: c.useYourRecoveryCode,
    approve: c.addADevice,
  };
  return titles[view.kind];
}

/**
 * `/account` (D52): one account per person, with no email and no password. It works without a
 * group, so a pairing link opens it on a new device. A new device signs in by scanning the code of
 * a signed-in device, or by showing its own code for a signed-in device to scan and approve.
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
  const { run, alert } = useStep(a.pair.expired);
  const location = useLocation();
  // Back from the SSO provider (D57): `?sso=<result>`. Read once, then taken out of the address.
  const [ssoReturn] = useState<SsoResult | null>(() => ssoResultIn(location.search));
  // Once, for the address it opened with.
  useAsyncEffect(async () => {
    if (ssoReturn === null) return;
    try {
      await finishSso(ssoReturn);
    } finally {
      await navigate('/account', { replace: true });
    }
  }, []);

  // An approve link opens nothing by itself (Fable review, A3): its code waits until the person
  // picks Add a device › Scan a code, and then stands for the scan.
  function go(next: AccountView) {
    toast.clear();
    const linked = next.kind === 'scan' && isSignedIn ? takePendingApprove() : null;
    const opens: AccountView = linked === null ? next : { kind: 'approve', code: linked };
    setOpened({ view: opens, signedIn: isSignedIn });
  }

  /** Signed out, a pairing code signs in; signed in, a device code asks first. */
  function scanned(text: string): boolean {
    const found = codeInLink(isSignedIn ? 'approve' : 'pair', text);
    if (found === null) return false;
    if (isSignedIn) {
      go({ kind: 'approve', code: found });
    } else {
      go(HOME);
      run(() => redeemPairCode(found));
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
          <SignedOut onCode={setCode} onView={go} />
        );
    }
  }

  const back = view.kind === 'home' || code !== null;
  return (
    <section aria-labelledby="screen-title" className="stack account">
      <PageHeader
        title={titleOf(view, isSignedIn)}
        onBack={() => {
          if (back) navigate(-1).catch(reportError);
          else go(HOME);
        }}
        backWithin={!back}
        backLabel={t.common.back}
      />
      {alert}
      {ssoReturn === null || code !== null ? null : (
        <Notice tone={SSO_WORKED.has(ssoReturn) ? 'info' : 'error'} role="status">
          {a.sso.results[ssoReturn](sso?.name ?? t.account.sso.section)}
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
