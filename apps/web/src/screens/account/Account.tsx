import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PageHeader } from '../../components/PageHeader';
import { useAccountsAvailable } from '../../features/instance';
import { parseApproveLink } from '../../features/account/device-code';
import { parsePairLink, pendingApprove, pendingClaim } from '../../features/account/pending';
import { passkeysSupported } from '../../features/account/passkey';
import { signedIn } from '../../features/account/session';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { ApproveDevice } from './ApproveDevice';
import { RecoveryCodeView } from './RecoveryCodeView';
import { ScanCode } from './ScanCode';
import { ShowDeviceCode } from './ShowDeviceCode';
import { ShowPairCode } from './ShowPairCode';
import { SignedIn } from './SignedIn';
import { RecoverForm, SignedOut, redeemPairCode, useStep } from './SignedOut';
import { problemText } from './problem';
import type { AccountView } from './views';

const HOME: AccountView = { kind: 'home' };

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
  const [opened, setOpened] = useState<{ view: AccountView; signedIn: boolean }>({
    view: HOME,
    signedIn: isSignedIn,
  });
  const view = opened.signedIn === isSignedIn ? opened.view : HOME;
  const [notice, setNotice] = useState<string | null>(null);
  const { problem, run } = useStep();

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

  /** A signed-out device scanned a pairing link: sign in with it. */
  function scannedPair(text: string): boolean {
    const pair = parsePairLink(text);
    if (pair === null) return false;
    go(HOME);
    void run(() => redeemPairCode(pair));
    return true;
  }

  /** A signed-in device scanned a device code: ask before it signs the device in. */
  function scannedDevice(text: string): boolean {
    const device = parseApproveLink(text);
    if (device === null) return false;
    go({ kind: 'approve', code: device });
    return true;
  }

  function body() {
    if (code !== null) return <RecoveryCodeView code={code} onDone={() => setCode(null)} />;
    if (!available) return <p className="notice notice--info">{a.unavailable}</p>;
    if (isSignedIn) return signedInBody();
    if (!passkeysSupported() && shown.kind === 'home') {
      return <p className="notice notice--warning">{a.unsupported}</p>;
    }
    return signedOutBody();
  }

  function signedInBody() {
    switch (shown.kind) {
      case 'show':
        return <ShowPairCode onScanInstead={() => go({ kind: 'scan' })} />;
      case 'scan':
        return <ScanCode onLink={scannedDevice} onShowInstead={() => go({ kind: 'show' })} />;
      case 'approve':
        return (
          <ApproveDevice
            code={shown.code}
            onDone={(message) => {
              go(HOME);
              setNotice(message);
            }}
          />
        );
      default:
        return <SignedIn onCode={setCode} onView={go} />;
    }
  }

  function signedOutBody() {
    switch (shown.kind) {
      case 'show':
        return <ShowDeviceCode onScanInstead={() => go({ kind: 'scan' })} />;
      case 'scan':
        return <ScanCode onLink={scannedPair} onShowInstead={() => go({ kind: 'show' })} />;
      case 'recover':
        return <RecoverForm onCode={setCode} />;
      default:
        return <SignedOut onCode={setCode} onView={go} />;
    }
  }

  const claimTo = session.status === 'ready' ? '/more/members' : '/who';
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
      {problem === null ? null : (
        <p role="alert" className="notice notice--error">
          {problem === 'code' ? a.pair.expired : problemText(problem)}
        </p>
      )}
      {isSignedIn && claim !== null && code === null ? (
        <Link className="button" to={claimTo} state={{ change: true }}>
          {a.toClaim}
        </Link>
      ) : null}
      {body()}
    </section>
  );
}

function titleOf(view: AccountView, isSignedIn: boolean): string {
  switch (view.kind) {
    case 'scan':
      return t.common.scanACode;
    case 'show':
      return isSignedIn ? t.common.addADevice : t.common.signIn;
    case 'recover':
      return t.common.useYourRecoveryCode;
    case 'approve':
      return t.common.addADevice;
    default:
      return t.common.yourAccount;
  }
}
