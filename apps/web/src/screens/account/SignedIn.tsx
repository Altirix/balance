import { useEffect, useState } from 'react';
import type { AccountResponse } from '@balance/schema';
import { ActionRow, AddRow, Card, Row, RowGroup, Rows } from '../../components/Card';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { CloseIcon, KeyIcon, PhoneIcon, SignOutIcon, TrashIcon } from '../../components/icons';
import { CameraIcon, LaptopIcon, QrCodeIcon } from './icons';
import {
  addPasskey,
  deleteAccount,
  readAccount,
  removePasskey,
  renewRecovery,
  signOut,
} from '../../features/account/account';
import { t } from '../../i18n';
import { useStep, type AccountView } from './parts';

interface SignedInProps {
  /** A new recovery code was made: show it once. */
  onCode: (code: string) => void;
  onView: (view: AccountView) => void;
}

type Step = 'show' | 'scan' | 'renew' | 'signOut' | 'delete';

const a = t.account;

/** Labels that name a phone or tablet; any other passkey is shown as a computer. */
const HANDHELD = /phone|android|pixel|galaxy|pad|tablet|mobile/i;

/** The device mark of a passkey row, guessed from its label ("iPhone", "Laptop"). */
export function passkeyIcon(label: string) {
  return HANDHELD.test(label) ? PhoneIcon : LaptopIcon;
}

/** The rows under the passkeys: what each says, and the step it runs. */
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

/** The account screen of a signed-in device (sheet 12): passkeys, devices, this account. */
export function SignedIn({ onCode, onView }: SignedInProps) {
  const [account, setAccount] = useState<AccountResponse | null>(null);
  const [asking, setAsking] = useState(false);
  const { busy, run, alert } = useStep();
  const steps: Record<Step, () => void> = {
    show: () => onView({ kind: 'show' }),
    scan: () => onView({ kind: 'scan' }),
    renew: () => void run(async () => onCode(await renewRecovery())),
    signOut: () => void run(signOut),
    delete: () => setAsking(true),
  };

  useEffect(() => {
    void run(async () => setAccount(await readAccount()));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once when the view opens
  }, []);

  return (
    <>
      {alert}
      {account === null ? null : (
        <Card id="passkeys-title" title={a.passkeys.heading} count={account.passkeys.length}>
          <Rows>
            {account.passkeys.map((key) => (
              <Row
                key={key.id}
                Icon={passkeyIcon(key.label)}
                label={key.label}
                sub={`${a.passkeys.added(key.created_on)} · ${a.passkeys.lastUsed(key.last_used_on)}`}
              >
                {account.passkeys.length <= 1 ? null : (
                  <button
                    type="button"
                    className="split-line__remove"
                    disabled={busy}
                    aria-label={a.passkeys.removeLabel(key.label)}
                    onClick={() => void run(async () => setAccount(await removePasskey(key.id)))}
                  >
                    <CloseIcon className="icon" />
                  </button>
                )}
              </Row>
            ))}
          </Rows>
          <AddRow
            label={a.passkeys.add}
            disabled={busy}
            onClick={() => void run(async () => setAccount(await addPasskey(t.common.thisDevice)))}
          />
        </Card>
      )}
      {ROW_GROUPS.map((group) => (
        <RowGroup key={group.id} id={group.id} heading={group.heading}>
          {group.rows.map(({ step, ...row }) => (
            <li key={step}>
              <ActionRow
                {...row}
                danger={step === 'delete'}
                disabled={busy}
                onClick={steps[step]}
              />
            </li>
          ))}
        </RowGroup>
      ))}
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
