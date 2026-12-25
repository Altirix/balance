import { dateInZone, deviceTimeZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { useState } from 'react';
import type { AccountResponse } from '@balance/schema';
import { ActionRow, AddRow, List, Row, RowGroup, Rows } from '../../components/Card';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import {
  CameraIcon,
  CloseIcon,
  KeyIcon,
  LinkIcon,
  PhoneIcon,
  ShieldIcon,
  SignOutIcon,
  TrashIcon,
} from '../../components/icons';
import { Notice } from '../../components/Notice';
import {
  addPasskey,
  deleteAccount,
  moveToSsoOnly,
  readAccount,
  removePasskey,
  renewRecovery,
  signOut,
  startSsoLink,
  unlinkSso,
} from '../../features/account/account';
import { t } from '../../i18n';
import { useSso, type SsoInfo } from '../../features/instance';
import { useAsyncEffect } from '../../components/useTask';
import { LaptopIcon, QrCodeIcon, useStep, type AccountView } from './parts';

type Step = 'show' | 'scan' | 'renew' | 'signOut' | 'delete';

/** Runs one change at a time, and shows its problem. */
type Run = (step: () => Promise<unknown>) => void;

const a = t.account;
const s = a.sso;

/** Labels that name a phone or tablet; any other passkey shows as a computer. */
const HANDHELD = /phone|android|pixel|galaxy|pad|tablet|mobile/i;

const ROW_GROUPS = [
  {
    id: 'device-title',
    heading: t.common.addADevice,
    rows: [
      { step: 'show', Icon: QrCodeIcon, label: a.device.show, sub: a.device.showHintSignedIn },
      { step: 'scan', Icon: CameraIcon, label: t.common.scanACode, sub: a.device.scanHintSignedIn },
    ],
  },
  {
    id: 'this-account-title',
    heading: a.thisAccount,
    rows: [
      { step: 'renew', Icon: KeyIcon, label: a.recovery.renew, sub: a.recovery.renewHint },
      { step: 'signOut', Icon: SignOutIcon, label: a.signOut },
      { step: 'delete', Icon: TrashIcon, label: t.common.deleteAccount, sub: a.remove.sub },
    ],
  },
] as const;

/** "2 Nov", with its year when that is not this one. */
const dayOf = (date: string) => formatShortDate(date, dateInZone(deviceTimeZone()));

/** The account screen of a signed-in device (sheet 12): passkeys, SSO, devices, this account. */
export function SignedIn(props: {
  /** A new recovery code was made: show it once. */
  onCode: (code: string) => void;
  onView: (view: AccountView) => void;
}) {
  const { onCode, onView } = props;
  const sso = useSso();
  const [account, setAccount] = useState<AccountResponse | null>(null);
  const [asking, setAsking] = useState(false);
  const { busy, run, alert } = useStep();
  const steps: Record<Step, () => void> = {
    show: () => onView({ kind: 'show' }),
    scan: () => onView({ kind: 'scan' }),
    renew: () => run(async () => onCode(await renewRecovery())),
    signOut: () => run(signOut),
    delete: () => setAsking(true),
  };

  // Read once when the view opens.
  useAsyncEffect(() => run(async () => setAccount(await readAccount())), []);

  const add = () => run(async () => setAccount(await addPasskey(t.common.thisDevice)));
  // SSO (D57): an SSO-only server hides what no longer signs in there. An account that moved to
  // SSO only shows no passkey card until it adds one again, and gets no new recovery code. There the
  // provider signs people in and out; only a link-only device, which a passkey opened, signs out here.
  const only = sso?.only === true;
  const groups = ROW_GROUPS.filter((g) => !only || g.id !== 'device-title').map((g) => ({
    ...g,
    rows: g.rows.filter(
      (row) =>
        (row.step !== 'renew' ||
          (!only && (account?.recovery !== false || account.sso === null))) &&
        (row.step !== 'signOut' || !only || account?.link_only === true),
    ),
  }));

  const actionRows = (shown: typeof groups) =>
    shown.map((group) => (
      <RowGroup key={group.id} id={group.id} heading={group.heading}>
        {group.rows.map(({ step, ...row }) => (
          <li key={step}>
            <ActionRow {...row} danger={step === 'delete'} disabled={busy} onClick={steps[step]} />
          </li>
        ))}
      </RowGroup>
    ));

  // An account with no SSO link on an SSO-only server opens this screen only, to link SSO; its
  // members stay locked meanwhile.
  if (account?.link_only === true && sso !== null) {
    return (
      <>
        {alert}
        <Notice tone="warning">{s.linkOnly(sso.name)}</Notice>
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={() => run(() => startSsoLink())}
        >
          <LinkIcon className="icon" />
          {s.link(sso.name)}
        </button>
        {actionRows(groups.filter((g) => g.id === 'this-account-title'))}
      </>
    );
  }

  return (
    <>
      {alert}
      {account === null || account.passkeys.length === 0 ? null : (
        <List id="passkeys-title" title={a.passkeys.heading} count={account.passkeys.length}>
          <Rows>
            {account.passkeys.map((key) => (
              <Row
                key={key.id}
                Icon={HANDHELD.test(key.label) ? PhoneIcon : LaptopIcon}
                label={key.label}
                sub={`${a.passkeys.added(dayOf(key.created_on))} · ${a.passkeys.lastUsed(dayOf(key.last_used_on))}`}
              >
                {account.passkeys.length <= 1 && account.sso === null ? null : (
                  <button
                    type="button"
                    className="split-line__remove"
                    disabled={busy}
                    aria-label={a.passkeys.removeLabel(key.label)}
                    onClick={() => run(async () => setAccount(await removePasskey(key.id)))}
                  >
                    <CloseIcon className="icon" />
                  </button>
                )}
              </Row>
            ))}
          </Rows>
          {only ? null : <AddRow label={a.passkeys.add} disabled={busy} onClick={add} />}
        </List>
      )}
      {sso === null || account === null ? null : (
        <SsoSection
          sso={sso}
          account={account}
          busy={busy}
          run={run}
          onAccount={setAccount}
          onAddPasskey={add}
        />
      )}
      {actionRows(groups)}
      {asking ? (
        <ConfirmSheet
          title={t.common.deleteAccount}
          closeLabel={t.common.keepIt}
          name={t.common.yourAccount}
          yes={a.remove.yes}
          failed={a.errors.failed}
          onYes={deleteAccount}
          onClose={() => setAsking(false)}
        >
          <p>{a.remove.confirm}</p>
          <p>{a.remove.hint}</p>
        </ConfirmSheet>
      ) : null}
    </>
  );
}

/**
 * The SSO link (D57), or the row to make it, and the way to drop the app passkeys. The provider's
 * name comes from the server, so every text takes it.
 */
function SsoSection(props: {
  sso: SsoInfo;
  account: AccountResponse;
  busy: boolean;
  run: Run;
  onAccount: (account: AccountResponse) => void;
  onAddPasskey: () => void;
}) {
  const { sso, account, busy, run, onAccount } = props;
  const [asking, setAsking] = useState(false);
  const linked = account.sso;
  const passkeys = account.passkeys.length;
  // Unlinking needs a passkey left, and is closed when SSO is the only way in.
  const canUnlink = !sso.only && passkeys > 0;
  return (
    <>
      <List id="sso-title" title={s.section}>
        {linked === null ? (
          <AddRow
            Icon={LinkIcon}
            label={s.link(sso.name)}
            disabled={busy}
            onClick={() => run(() => startSsoLink())}
          />
        ) : (
          <>
            <Rows>
              <Row
                Icon={ShieldIcon}
                label={sso.name}
                sub={s.linked(dayOf(linked.linked_on), dayOf(linked.last_used_on))}
              >
                {canUnlink ? (
                  <button
                    type="button"
                    className="split-line__remove"
                    disabled={busy}
                    aria-label={s.unlinkLabel(sso.name)}
                    onClick={() => run(async () => onAccount(await unlinkSso()))}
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
      </List>
      {linked !== null && (passkeys > 0 || account.recovery) ? (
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
          failed={a.errors.failed}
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
