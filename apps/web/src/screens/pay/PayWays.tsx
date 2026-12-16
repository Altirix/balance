import { useId, useState, type ReactNode } from 'react';
import { readUkBank, ukBankText, type PaymentResult } from '@balance/core';
import type { PaymentHandle } from '@balance/schema';
import { BottomSheet } from '../../components/BottomSheet';
import { ActionRow, OpenRow, Rows } from '../../components/Card';
import { HandleLabel } from '../../components/HandleLabel';
import { CopyIcon } from '../../components/icons';
import { useModal } from '../../components/useModal';
import { handleKey, shownValue } from '../../features/settlements/handle-text';
import { t } from '../../i18n';
import { ExternalIcon } from './icons';

/** A saved detail of the payee and what it can do for this payment. */
export interface PayItem {
  handle: PaymentHandle;
  option: PaymentResult;
}

interface PayWaysProps {
  /** In the order to show: the suggested one first. */
  items: readonly PayItem[];
  suggested: PaymentHandle | null;
  currency: string;
  /** The payee's IBAN, added to Copy all details of a UK account. */
  iban: string | undefined;
  onOpen: () => void;
}

/**
 * Every way to pay the payee, one card row each: an app link opens the app, bank details open a
 * sheet to copy them, a way that cannot take this payment says why. The suggested one is tagged.
 */
export function PayWays({ items, suggested, currency, iban, onOpen }: PayWaysProps) {
  const [open, setOpen] = useState<PayItem | null>(null);
  return (
    <>
      <div className="split-card">
        <Rows>
          {items.map((item) => (
            <WayRow
              key={handleKey(item.handle)}
              item={item}
              suggested={item.handle === suggested}
              currency={currency}
              onOpen={onOpen}
              onCopy={() => setOpen(item)}
            />
          ))}
        </Rows>
      </div>
      {open === null ? null : <CopySheet item={open} iban={iban} onClose={() => setOpen(null)} />}
    </>
  );
}

function WayRow(props: {
  item: PayItem;
  suggested: boolean;
  currency: string;
  onOpen: () => void;
  onCopy: () => void;
}) {
  const s = t.pay.screen;
  const { handle, option } = props.item;
  const name = t.pay.providers[handle.provider];
  // The tag stays whole; the name and kind give way.
  const label = (
    <span className="pay-way__title">
      <span className="pay-way__name">
        <HandleLabel handle={handle} kinds={t.pay.providers} />
      </span>
      {props.suggested ? <span className="badge badge--accent">{t.common.suggested}</span> : null}
    </span>
  );
  const value = (
    <span className="pay-way__sub" translate="no">
      {option.ok ? shownOf(handle, option) : handle.value}
    </span>
  );
  if (!option.ok) {
    const r = s.refusal;
    const why =
      option.reason === 'currency_not_supported'
        ? r.currency_not_supported(name, props.currency)
        : option.reason === 'handle_invalid'
          ? r.handle_invalid(name)
          : r[option.reason];
    return <OpenRow label={label} sub={why} disabled />;
  }
  if (option.kind === 'link') {
    return (
      <li className="split-line">
        <a
          className="open-row"
          href={option.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={s.open(handle.label ?? name)}
          onClick={props.onOpen}
        >
          <span className="split-line__who">
            <span className="split-line__name">{label}</span>
            <span className="split-line__sub">{value}</span>
          </span>
          <ExternalIcon className="icon more__row-chevron" />
        </a>
      </li>
    );
  }
  return <OpenRow label={label} sub={value} onClick={props.onCopy} />;
}

/** The row's second line: the account, the IBAN in groups of four, or the details. */
function shownOf(handle: PaymentHandle, option: PaymentResult & { ok: true }): string {
  return option.kind === 'copy' && option.field === 'iban' ? option.value : shownValue(handle);
}

/** The lines of a detail to copy one at a time, and the text Copy all details copies. */
function linesOf(item: PayItem, iban: string | undefined) {
  const u = t.members.ukBank;
  const s = t.pay.screen;
  const { handle, option } = item;
  if (!option.ok || option.kind !== 'copy') return null;
  if (option.field === 'uk_bank') {
    const d = readUkBank(option.value);
    if (d === null) return null;
    return {
      rows: [
        [u.name, d.name, u.copyRow(u.name)],
        [u.sortCode, d.sortCode, u.copyRow(u.sortCode)],
        [u.account, d.account, u.copyRow(u.account)],
      ] as const,
      all: ukBankText(d, iban),
      epc: null,
    };
  }
  const label = t.pay.providers[handle.provider];
  const name = option.field === 'iban' ? s.copyIban : s.copyDetails;
  return { rows: [[label, option.value, name]] as const, all: null, epc: option.epc };
}

function CopySheet(props: { item: PayItem; iban: string | undefined; onClose: () => void }) {
  const u = t.members.ukBank;
  const s = t.pay.screen;
  const { handle } = props.item;
  const uid = useId();
  const { rootRef, keepRef, onKeyDown } = useModal(props.onClose, false);
  const [status, setStatus] = useState<string>(u.tapToCopy);
  const lines = linesOf(props.item, props.iban);
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setStatus(u.copied);
    } catch {
      setStatus(u.copyFailed);
    }
  }
  let extra: ReactNode = null;
  if (lines?.all != null) {
    const all = lines.all;
    extra = (
      <button type="button" className="button button--block" onClick={() => void copy(all)}>
        {u.copyAll}
      </button>
    );
  } else if (lines?.epc != null) {
    const epc = lines.epc;
    extra = (
      <>
        <button
          type="button"
          className="button button--block button--secondary"
          onClick={() => void copy(epc)}
        >
          {s.copyEpc}
        </button>
        <p className="field__hint">{s.epcHint}</p>
      </>
    );
  }
  return (
    <BottomSheet
      modal={{ rootRef, onKeyDown }}
      titleId={`${uid}-title`}
      title={handle.label ?? t.pay.providers[handle.provider]}
      closeLabel={t.common.close}
      closeRef={keepRef}
      className="handle-sheet"
      onClose={props.onClose}
    >
      <div className="split-card">
        <Rows>
          {(lines?.rows ?? []).map(([label, text, name]) => (
            <li key={label}>
              <ActionRow
                Icon={null}
                label={label}
                value={<span translate="no">{text}</span>}
                End={CopyIcon}
                name={name}
                onClick={() => void copy(text)}
              />
            </li>
          ))}
        </Rows>
      </div>
      {extra}
      <p role="status" className="field__hint">
        {status}
      </p>
    </BottomSheet>
  );
}
