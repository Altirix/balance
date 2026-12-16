import { useId, useState } from 'react';
import { formatIban, readUkBank, ukBankText, type UkBankDetails } from '@balance/core';
import type { PaymentHandle } from '@balance/schema';
import { BottomSheet } from '../../components/BottomSheet';
import { ActionRow, OpenRow, Rows } from '../../components/Card';
import { CopyIcon } from '../../components/icons';
import { useModal } from '../../components/useModal';
import { handleKey, handleTitle, shownValue } from '../../features/settlements/handle-text';
import { t } from '../../i18n';

interface Props {
  /** The payee's UK bank accounts, in saved order. */
  accounts: readonly PaymentHandle[];
  /** The account whose "Use for" category holds most of what is owed, if any. */
  suggested: PaymentHandle | null;
  /** The payee's IBAN, added to Copy all details. */
  iban: string | undefined;
}

/**
 * The payee's UK bank accounts, each a row like on the member screen, the suggested one first and
 * tagged.
 * A row opens a sheet to copy the account name, sort code or account number one at a time, or
 * all of them in the form banking apps read.
 */
export function UkBankWay({ accounts, suggested, iban }: Props) {
  const [open, setOpen] = useState<PaymentHandle | null>(null);
  const details = open === null ? null : readUkBank(open.value);
  // The suggested account comes first.
  const shown =
    suggested === null ? accounts : [suggested, ...accounts.filter((a) => a !== suggested)];
  return (
    <>
      <p className="field__label">{t.pay.providers.uk_bank}</p>
      <div className="split-card">
        <Rows>
          {shown.map((account) => (
            <OpenRow
              key={handleKey(account)}
              label={
                account === suggested ? (
                  <>
                    {handleTitle(account)}{' '}
                    <span className="badge badge--accent">{t.common.suggested}</span>
                  </>
                ) : (
                  handleTitle(account)
                )
              }
              sub={<span translate="no">{shownValue(account)}</span>}
              onClick={() => setOpen(account)}
            />
          ))}
        </Rows>
      </div>
      {open === null || details === null ? null : (
        <CopySheet
          title={handleTitle(open)}
          details={details}
          iban={iban}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

function CopySheet(props: {
  title: string;
  details: UkBankDetails;
  iban: string | undefined;
  onClose: () => void;
}) {
  const u = t.members.ukBank;
  const { details, iban } = props;
  const uid = useId();
  const { rootRef, keepRef, onKeyDown } = useModal(props.onClose, false);
  const [status, setStatus] = useState<string>(u.tapToCopy);
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setStatus(u.copied);
    } catch {
      setStatus(u.copyFailed);
    }
  }
  const rows = [
    [u.name, details.name],
    [u.sortCode, details.sortCode],
    [u.account, details.account],
  ] as const;
  return (
    <BottomSheet
      modal={{ rootRef, onKeyDown }}
      titleId={`${uid}-title`}
      title={props.title}
      closeLabel={t.common.close}
      closeRef={keepRef}
      className="handle-sheet"
      onClose={props.onClose}
    >
      <div className="split-card">
        <Rows>
          {rows.map(([label, text]) => (
            <li key={label}>
              <ActionRow
                Icon={null}
                label={label}
                value={<span translate="no">{text}</span>}
                End={CopyIcon}
                name={u.copyRow(label)}
                onClick={() => void copy(text)}
              />
            </li>
          ))}
        </Rows>
      </div>
      <button
        type="button"
        className="button button--block"
        onClick={() =>
          void copy(ukBankText(details, iban === undefined ? undefined : formatIban(iban)))
        }
      >
        {u.copyAll}
      </button>
      <p role="status" className="field__hint">
        {status}
      </p>
    </BottomSheet>
  );
}
