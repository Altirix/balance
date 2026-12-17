import { useState, type FormEvent } from 'react';
import { MAX_PASSKEY_LABEL_LENGTH } from '@balance/schema';
import { ActionRow, Card, Row, RowGroup, Rows } from '../../components/Card';
import { KeyIcon, UndoIcon } from '../../components/icons';
import { CameraIcon, QrCodeIcon } from './icons';
import { claimPair, createAccount, recover, signIn } from '../../features/account/account';
import { clearPair, pendingPair } from '../../features/account/pending';
import { t } from '../../i18n';
import { useSso } from '../../features/instance';
import { useStep, type AccountView } from './parts';
import { SsoStartCard } from './Sso';

interface SignedOutProps {
  /** A new recovery code was made: show it once. */
  onCode: (code: string) => void;
  onView: (view: AccountView) => void;
}

/** Signs in with a pairing code, which works once: used or refused, it is gone. */
export async function redeemPairCode(code: string): Promise<void> {
  try {
    await claimPair(code);
  } finally {
    await clearPair();
  }
}

/** The account screen of a device that is not signed in: create, or sign in another way. */
export function SignedOut({ onCode, onView }: SignedOutProps) {
  const a = t.account;
  const pair = pendingPair.use();
  const sso = useSso();
  const [label, setLabel] = useState<string>(t.common.thisDevice);
  const { busy, run, alert } = useStep(pair === null ? null : a.pair.expired);

  const create = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => onCode(await createAccount(label.trim() || t.common.thisDevice)));
  };

  return (
    <>
      {alert}
      {pair === null ? null : (
        <Card id="pair-title" title={a.pair.heading}>
          <p className="split-card__note">{a.pair.hint}</p>
          <div className="button-row">
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => void run(() => redeemPairCode(pair))}
            >
              {a.pair.submit}
            </button>
            <button
              type="button"
              className="button button--secondary"
              onClick={() => void clearPair()}
            >
              {a.pair.dismiss}
            </button>
          </div>
        </Card>
      )}

      {sso === null ? null : <SsoStartCard sso={sso} busy={busy} run={run} />}

      {sso?.only === true ? null : (
        <form className="member-card" onSubmit={create} noValidate aria-labelledby="create-title">
          <h2 id="create-title">
            {sso === null ? a.create.heading : a.sso.createHeading(sso.name)}
          </h2>
          <p className="field__hint">{a.intro}</p>
          <div className="field">
            <label className="field__label" htmlFor="passkey-label">
              {a.create.label}
            </label>
            <input
              id="passkey-label"
              className="input"
              value={label}
              maxLength={MAX_PASSKEY_LABEL_LENGTH}
              autoComplete="off"
              onChange={(e) => setLabel(e.target.value)}
            />
          </div>
          <button
            type="submit"
            className={sso === null ? 'button' : 'button button--secondary'}
            disabled={busy}
          >
            {a.create.submit}
          </button>
        </form>
      )}

      {/* On an SSO-only server, an account made before SSO signs in to link it (D53). */}
      <RowGroup
        id="sign-in-title"
        heading={sso?.only === true ? a.sso.olderHeading(sso.name) : a.signIn.heading}
      >
        {SIGN_IN_ROWS.filter((row) => sso?.only !== true || ONLY_ROWS.has(row.view)).map((row) => (
          <li key={row.view}>
            <ActionRow
              Icon={row.Icon}
              label={row.label}
              sub={row.sub}
              disabled={row.view === 'home' && busy}
              onClick={() => (row.view === 'home' ? void run(signIn) : onView({ kind: row.view }))}
            />
          </li>
        ))}
      </RowGroup>
    </>
  );
}

/** The ways in that still open an account made before SSO, on an SSO-only server (D53). */
const ONLY_ROWS = new Set<string>(['home', 'recover']);

/** The ways in with an account made elsewhere; `home` signs in with a passkey right here. */
const SIGN_IN_ROWS = [
  { view: 'home', Icon: KeyIcon, label: t.account.signIn.submit, sub: t.account.signIn.hint },
  {
    view: 'scan',
    Icon: CameraIcon,
    label: t.common.scanACode,
    sub: t.account.device.scanHintSignedOut,
  },
  {
    view: 'show',
    Icon: QrCodeIcon,
    label: t.account.device.show,
    sub: t.account.device.showHintSignedOut,
  },
  {
    view: 'recover',
    Icon: UndoIcon,
    label: t.common.useYourRecoveryCode,
    sub: t.account.recover.openHint,
  },
] as const;

/** The recovery code form. */
export function RecoverForm({ onCode }: { onCode: (code: string) => void }) {
  const a = t.account;
  const [code, setCode] = useState('');
  const { busy, run, alert } = useStep();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => onCode(await recover(code)));
  };
  return (
    <form className="stack" onSubmit={submit} noValidate>
      {alert}
      <Card id="recover-title" title={t.common.useYourRecoveryCode}>
        <Rows>
          <Row
            className="details-card__row"
            label={<label htmlFor="recovery-field">{t.common.recoveryCode}</label>}
          >
            <input
              id="recovery-field"
              className="details-card__input"
              value={code}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              onChange={(e) => setCode(e.target.value)}
              aria-describedby="recovery-hint"
            />
          </Row>
        </Rows>
      </Card>
      <p id="recovery-hint" className="field__hint">
        {a.recover.hint}
      </p>
      <button type="submit" className="button" disabled={busy}>
        {a.recover.submit}
      </button>
    </form>
  );
}
