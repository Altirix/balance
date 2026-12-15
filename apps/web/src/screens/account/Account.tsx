import { useState } from 'react';
import { Link, useNavigate } from '../../app/router';
import { PageHeader } from '../../components/PageHeader';
import {
  codeInLink,
  offerDeviceCode,
  offerPairCode,
  passkeysSupported,
} from '../../features/account/account';
import { signedIn } from '../../features/account/session';
import { pendingApprove, pendingClaim } from '../../features/account/pending';
import { useAccountsAvailable } from '../../features/instance';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { ApproveDevice, ScanCode, ShowCode } from './Codes';
import { RecoveryCodeView, useStep, type AccountView } from './parts';
import { RecoverForm, SignedOut, redeemPairCode } from './SignedOut';
import { SignedIn } from './SignedIn';

const HOME: AccountView = { kind: 'home' };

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
  const isSignedIn = signedIn.use();
  const claim = pendingClaim.use();
  const approve = pendingApprove.use();
  const session = useGroupSession();
  const [code, setCode] = useState<string | null>(null);
  // A view belongs to the side it was opened on: signing in or out goes back home.
  const [opened, setOpened] = useState({ view: HOME, signedIn: isSignedIn });
  const view = opened.signedIn === isSignedIn ? opened.view : HOME;
  const [notice, setNotice] = useState<string | null>(null);
  const { run, alert } = useStep(a.pair.expired);

  // A scanned approve link opened this page: approve it once signed in.
  const shown: AccountView =
    view.kind === 'home' && isSignedIn && approve !== null
      ? { kind: 'approve', code: approve }
      : view;

  function go(next: AccountView) {
    setNotice(null);
    if (shown.kind === 'approve') pendingApprove.set(null);
    setOpened({ view: next, signedIn: isSignedIn });
  }

  /** Signed out, a scanned pairing link signs in; signed in, a scanned device code asks first. */
  function scanned(text: string): boolean {
    const found = codeInLink(isSignedIn ? 'approve' : 'pair', text);
    if (found === null) return false;
    if (isSignedIn) {
      go({ kind: 'approve', code: found });
    } else {
      go(HOME);
      void run(() => redeemPairCode(found));
    }
    return true;
  }

  function body() {
    const d = a.device;
    if (code !== null) return <RecoveryCodeView code={code} onDone={() => setCode(null)} />;
    if (!available) return <p className="notice notice--info">{a.unavailable}</p>;
    if (!isSignedIn && !passkeysSupported() && shown.kind === 'home') {
      return <p className="notice notice--warning">{a.unsupported}</p>;
    }
    switch (shown.kind) {
      case 'scan':
        return <ScanCode onLink={scanned} onShowInstead={() => go({ kind: 'show' })} />;
      case 'show':
        return (
          <ShowCode
            make={isSignedIn ? offerPairCode : offerDeviceCode}
            title={isSignedIn ? d.titleSignedIn : d.titleSignedOut}
            hint={isSignedIn ? d.showPairHint : d.showDeviceHint}
            after={isSignedIn ? d.afterHint : undefined}
            switchLabel={isSignedIn ? d.scanOtherInstead : d.scanInstead}
            onSwitch={() => go({ kind: 'scan' })}
          />
        );
      case 'approve': {
        const done = (message: string | null) => {
          go(HOME);
          setNotice(message);
        };
        return <ApproveDevice code={shown.code} onDone={done} />;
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

  const back = shown.kind === 'home' || code !== null;
  return (
    <section aria-labelledby="screen-title" className="stack account">
      <PageHeader
        title={titleOf(shown, isSignedIn)}
        onBack={() => (back ? void navigate(-1) : go(HOME))}
        backLabel={t.common.back}
      />
      {notice === null ? null : (
        <p role="status" className="notice notice--success">
          {notice}
        </p>
      )}
      {alert}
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
    </section>
  );
}
