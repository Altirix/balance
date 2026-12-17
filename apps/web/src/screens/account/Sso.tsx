import { useState } from 'react';
import type { AccountResponse } from '@balance/schema';
import { AddRow, Card, Row, Rows } from '../../components/Card';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { CloseIcon, LinkIcon, ShieldIcon } from '../../components/icons';
import { Notice } from '../../components/Notice';
import { moveToSsoOnly, startSsoLink, startSsoSignIn, unlinkSso } from '../../features/account/sso';
import type { SsoInfo } from '../../features/instance';
import { t } from '../../i18n';

/**
 * The SSO parts of the account screen (D53). The provider's name comes from the server
 * (`SSO_NAME`), so every text takes it.
 */

const s = t.account.sso;

/** A step of the account screen: runs one change at a time, and shows its problem. */
type Run = (step: () => Promise<unknown>) => Promise<void>;

/**
 * Signed out: one button to the provider. With SSO only it carries the account intro, as the
 * create card does with passkeys.
 */
export function SsoStartCard({ sso, busy, run }: { sso: SsoInfo; busy: boolean; run: Run }) {
  return (
    <section className="member-card" aria-labelledby="sso-title">
      <h2 id="sso-title">{sso.only ? t.account.create.heading : s.heading(sso.name)}</h2>
      <p className="field__hint">{sso.only ? s.intro(sso.name) : s.hint}</p>
      <button
        type="button"
        className="button"
        disabled={busy}
        onClick={() => void run(() => startSsoSignIn())}
      >
        <ShieldIcon className="icon" />
        {s.submit(sso.name)}
      </button>
    </section>
  );
}

interface SsoSectionProps {
  sso: SsoInfo;
  account: AccountResponse;
  busy: boolean;
  run: Run;
  onAccount: (account: AccountResponse) => void;
  onAddPasskey: () => void;
}

/** Signed in: the SSO link, or the row to make it, and the way to drop the app passkeys. */
export function SsoSection(props: SsoSectionProps) {
  const { sso, account, busy, run, onAccount } = props;
  const [asking, setAsking] = useState(false);
  const linked = account.sso;
  const passkeys = account.passkeys.length;
  // Unlinking needs a passkey left, and is closed when SSO is the only way in.
  const canUnlink = !sso.only && passkeys > 0;
  const canMove = linked !== null && (passkeys > 0 || account.recovery);
  return (
    <>
      <Card id="sso-title" title={s.section}>
        {linked === null ? (
          <AddRow
            Icon={LinkIcon}
            label={s.link(sso.name)}
            disabled={busy}
            onClick={() => void run(() => startSsoLink())}
          />
        ) : (
          <>
            <Rows>
              <Row
                Icon={ShieldIcon}
                label={sso.name}
                sub={s.linked(linked.linked_on, linked.last_used_on)}
              >
                {canUnlink ? (
                  <button
                    type="button"
                    className="split-line__remove"
                    disabled={busy}
                    aria-label={s.unlinkLabel(sso.name)}
                    onClick={() => void run(async () => onAccount(await unlinkSso()))}
                  >
                    <CloseIcon className="icon" />
                  </button>
                ) : null}
              </Row>
            </Rows>
            {passkeys === 0 && !sso.only ? (
              <AddRow label={s.addPasskeyToo} disabled={busy} onClick={props.onAddPasskey} />
            ) : null}
          </>
        )}
      </Card>
      {canMove ? (
        <section className="member-card" aria-labelledby="sso-move-title">
          <h2 id="sso-move-title">{s.move.heading(sso.name)}</h2>
          <p className="field__hint">{s.move.hint(sso.name)}</p>
          <button
            type="button"
            className="button button--secondary"
            disabled={busy}
            onClick={() => setAsking(true)}
          >
            {s.move.submit(sso.name)}
          </button>
        </section>
      ) : null}
      {asking ? (
        <ConfirmSheet
          title={s.move.submit(sso.name)}
          closeLabel={s.move.keep}
          name={s.move.what(passkeys, account.recovery)}
          yes={s.move.yes}
          failed={t.account.errors.failed}
          onYes={async () => {
            onAccount(await moveToSsoOnly());
            setAsking(false);
          }}
          onClose={() => setAsking(false)}
        >
          <p>{s.move.next(sso.name)}</p>
          <p>{s.move.back(sso.name)}</p>
        </ConfirmSheet>
      ) : null}
    </>
  );
}

/**
 * An account with no SSO link on an SSO-only server (D53): it opens this screen only, to link SSO.
 * Its members stay locked meanwhile.
 */
export function LinkOnlyNotice({ sso, busy, run }: { sso: SsoInfo; busy: boolean; run: Run }) {
  return (
    <>
      <Notice tone="warning">{s.linkOnly(sso.name)}</Notice>
      <button
        type="button"
        className="button"
        disabled={busy}
        onClick={() => void run(() => startSsoLink())}
      >
        <LinkIcon className="icon" />
        {s.link(sso.name)}
      </button>
    </>
  );
}
