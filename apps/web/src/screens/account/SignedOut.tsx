import { useRef, type FormEvent } from 'react';
import { MAX_PASSKEY_LABEL_LENGTH } from '@balance/schema';
import { ActionRow, Card, Row, RowGroup, Rows } from '../../components/Card';
import { CameraIcon, KeyIcon, ShieldIcon, UndoIcon } from '../../components/icons';

import {
  claimPair,
  createAccount,
  recover,
  signIn,
  startSsoSignIn,
} from '../../features/account/account';
import { clearPair, pendingPair } from '../../features/account/pending';
import { t } from '../../i18n';
import { useSso } from '../../features/instance';
import { QrCodeIcon, useStep, type AccountView } from './parts';

/** Signs in with a pairing code, which works once: used or refused, it is gone. */
export async function redeemPairCode(code: string): Promise<void> {
  try {
    await claimPair(code);
  } finally {
    await clearPair();
  }
}

const a = t.account;

/** The account screen of a device that is not signed in: create, or sign in another way. */
export function SignedOut(props: {
  /** A new recovery code was made: show it once. */
  onCode: (code: string) => void;
  onView: (view: AccountView) => void;
}) {
  const { onCode, onView } = props;
  const pair = pendingPair.use();
  const sso = useSso();
  // Read when the form is sent: nothing else shows what is typed.
  const label = useRef<HTMLInputElement>(null);
  const { busy, run, alert } = useStep(pair === null ? null : a.pair.expired);

  const create = (event: FormEvent) => {
    event.preventDefault();
    const typed = label.current?.value.trim() ?? '';
    run(async () => onCode(await createAccount(typed || t.common.thisDevice)));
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
              onClick={() => run(() => redeemPairCode(pair))}
            >
              {a.pair.submit}
            </button>
            <button
              type="button"
              className="button button--secondary"
              onClick={() => {
                clearPair().catch(reportError);
              }}
            >
              {a.pair.dismiss}
            </button>
          </div>
        </Card>
      )}

      {/* With SSO only, the SSO card carries the account intro, as the create card does. */}
      {sso === null ? null : (
        <section className="member-card" aria-labelledby="sso-title">
          <h2 id="sso-title">{sso.only ? a.create.heading : a.sso.heading(sso.name)}</h2>
          <p className="field__hint">{sso.only ? a.sso.intro(sso.name) : a.sso.hint}</p>
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => run(() => startSsoSignIn())}
          >
            <ShieldIcon className="icon" />
            {a.sso.submit(sso.name)}
          </button>
        </section>
      )}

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
              ref={label}
              defaultValue={t.common.thisDevice}
              maxLength={MAX_PASSKEY_LABEL_LENGTH}
              autoComplete="off"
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

      {/* On an SSO-only server, an account made before SSO signs in to link it (D57). */}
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
              onClick={() => (row.view === 'home' ? run(signIn) : onView({ kind: row.view }))}
            />
          </li>
        ))}
      </RowGroup>
    </>
  );
}

/** The ways in that still open an account made before SSO, on an SSO-only server (D57). */
const ONLY_ROWS = new Set<string>(['home', 'recover']);

/** The ways in with an account made elsewhere; `home` signs in with a passkey right here. */
const SIGN_IN_ROWS = [
  { view: 'home', Icon: KeyIcon, label: a.signIn.submit, sub: a.signIn.hint },
  { view: 'scan', Icon: CameraIcon, label: t.common.scanACode, sub: a.device.scanHintSignedOut },
  { view: 'show', Icon: QrCodeIcon, label: a.device.show, sub: a.device.showHintSignedOut },
  { view: 'recover', Icon: UndoIcon, label: t.common.useYourRecoveryCode, sub: a.recover.openHint },
] as const;

export function RecoverForm({ onCode }: { onCode: (code: string) => void }) {
  // Read when the form is sent: nothing else shows what is typed.
  const code = useRef<HTMLInputElement>(null);
  const { busy, run, alert } = useStep();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const typed = code.current?.value ?? '';
    run(async () => onCode(await recover(typed)));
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
              ref={code}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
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
