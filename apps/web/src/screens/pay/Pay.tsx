import { useEffect, useId, useState, type ReactNode } from 'react';
import { readUkBank, ukBankText } from '@balance/core';
import type { PaymentHandle } from '@balance/schema';
import { useNavigate, useSearchParams } from '../../app/router';
import { BottomSheet } from '../../components/BottomSheet';
import { ActionRow, List, OpenRow, PlainRows, Rows, SectionLabel } from '../../components/Card';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { AmountField } from '../../components/form/AmountField';
import {
  amountError,
  usePaymentForm,
  type PaymentForm,
} from '../../features/settlements/payment-form';
import { RateSection } from '../../components/form/RateSection';
import { HandleLabel, HandleTile } from '../../components/HandleLabel';
import { CopyIcon, Icon, type IconProps } from '../../components/icons';
import { FieldError, Notice } from '../../components/Notice';
import { PageHeader } from '../../components/PageHeader';
import { useModal } from '../../components/useModal';
import { amountToInputText, formatAmount, formatWithBase } from '../../components/money';
import { Panel } from '../../components/Panel';
import { navigateUp } from '../../app/up';
import { useGroupView, type GroupView } from '../../features/settlements/group-view';
import { handleKey, shownValue } from '../../features/settlements/handle-text';
import { payTarget, readAmount } from '../../features/settlements/model';
import {
  handleChangeNeedsNotice,
  payWays,
  useHandleChange,
  type PayItem,
} from '../../features/settlements/pay';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import '../../styles/badge.css';
import '../../styles/balances.css';
import '../../styles/settle-up.css';

const s = t.pay.screen;

/** Pay: a payment app for a suggested transfer, then "Mark as paid?" (F11, F12, D22). */
export function Pay() {
  const g = useGroupView();
  const [params] = useSearchParams();
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const target = g === null ? null : payTarget(g.view, g.who.memberId, from, to);
  // Pay opens only for a transfer this device's member owes (UI-7), and stays open once it did:
  // a payment that settles the transfer must not swap the form for the notice mid-save.
  const pair = `${from}>${to}`;
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  if (target === 'owed' && openedFor !== pair) setOpenedFor(pair);
  const open = target === 'owed' || openedFor === pair;
  return (
    <section aria-labelledby="screen-title" className="settle">
      <PageHeader title={s.title} backTo="/group" backLabel={t.common.backToBalances} />
      {g === null ? null : open ? (
        <PayForm g={g} from={from} to={to} />
      ) : (
        <p className="notice notice--info">{s.noTransfer}</p>
      )}
    </section>
  );
}

function PayForm({ g, from, to }: { g: GroupView; from: string; to: string }) {
  const { view } = g;
  const navigate = useNavigate();
  const suggested = view.transfers.find((x) => x.from === from && x.to === to);
  const [sendTyped, setSendTyped] = useState<string | null>(null);
  // `opened` once a payment app opened from here; `asking` while "Mark as paid?" shows.
  const [visit, setVisit] = useState({ opened: false, asking: false });
  // The link's amount follows the suggested transfer until the member types; the amount paid
  // follows the link's amount.
  const sendTextOf = (currency: string) =>
    sendTyped ??
    (suggested && currency === view.currency ? amountToInputText(suggested.amount, currency) : '');
  const form = usePaymentForm({
    g,
    from,
    to,
    id: 'pay',
    followed: sendTextOf,
    onSaved: () => navigateUp(navigate, '/group'),
  });
  const sendText = sendTextOf(form.currency);
  const send = readAmount(sendText, form.currency);
  const handles = g.state.members[to]?.data.payment_handles ?? [];
  // Who last changed the payee's details. The options wait for it (T2).
  const change = useHandleChange(g.who.groupId, to);
  const ways =
    send.minor === null || change === undefined
      ? null
      : payWays(g.counted, from, to, {
          amount: send.minor,
          currency: form.currency,
          note: s.linkNote,
          payeeName: view.nameOf(to),
        });

  // After a payment app opened, ask "Mark as paid?" when this page is visible again.
  useEffect(() => {
    if (!visit.opened) return;
    const back = () => {
      if (document.visibilityState === 'visible') setVisit({ opened: true, asking: true });
    };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => {
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('focus', back);
    };
  }, [visit.opened]);

  return (
    <>
      <Panel className="stack">
        <div>
          <h2 className="settle__pair">
            {t.balances.transferText(view.nameOf(from), view.nameOf(to))}
          </h2>
          <p className="field__hint">
            {suggested ? s.suggested(formatAmount(suggested.amount, view.currency)) : null}
          </p>
        </div>
        <AmountField
          id="pay-send"
          label={s.amountLabel}
          value={sendText}
          currency={form.currency}
          onChange={(value) => {
            setSendTyped(value);
            form.setText(null);
          }}
          error={sendTyped === null ? null : amountError(send.problem, form.currency)}
          hint={s.amountHint}
        />
        <div className="field">
          <CurrencyPicker
            id="pay-currency"
            label={t.currency.settle.currency}
            value={form.currency}
            onChange={(code) => {
              form.setCurrency(code);
              setSendTyped(null);
            }}
          />
        </div>
      </Panel>
      <section aria-labelledby="pay-ways-title" className="stack">
        <SectionLabel id="pay-ways-title">{s.waysTitle(view.nameOf(to))}</SectionLabel>
        {handles.length > 0 ? (
          <ChangeNotice g={g} payeeId={to} change={change ?? null} />
        ) : (
          <Notice>{s.noHandles(view.nameOf(to))}</Notice>
        )}
        {ways ? (
          <PayWays
            {...ways}
            currency={form.currency}
            onOpen={() => setVisit((v) => ({ ...v, opened: true }))}
          />
        ) : null}
        {visit.opened ? <p className="field__hint">{s.afterOpen}</p> : null}
      </section>
      {visit.asking ? (
        <PayPrompt
          form={form}
          baseCurrency={view.currency}
          onNotYet={() => {
            setVisit((v) => ({ ...v, asking: false }));
            form.cancelConfirm();
          }}
        />
      ) : (
        <div className="settle__actions">
          <button
            type="button"
            className="button button--block"
            onClick={() => setVisit((v) => ({ ...v, asking: true }))}
          >
            {t.common.markAsPaid}
          </button>
        </div>
      )}
    </>
  );
}

/** Focuses an element once, when it mounts: a stable ref, so later draws leave the focus be. */
function focusOnMount(element: HTMLElement | null) {
  element?.focus();
}

/**
 * "Mark as paid?": the amount paid, its rate, the transfers left, the overpayment warning, the
 * save failure, and the save. Takes the focus when it shows.
 */
function PayPrompt({
  form,
  ...props
}: {
  form: PaymentForm;
  baseCurrency: string;
  onNotYet: () => void;
}) {
  const ok = form.amount.minor !== null;
  return (
    <form
      className="stack pay__prompt"
      noValidate
      aria-labelledby="pay-prompt-title"
      onSubmit={(e) => {
        e.preventDefault();
        form.markPaid(e.currentTarget);
      }}
    >
      <h2 id="pay-prompt-title" ref={focusOnMount} tabIndex={-1}>
        {s.promptTitle}
      </h2>
      <AmountField
        id="pay-amount"
        label={s.paidLabel}
        value={form.text}
        currency={form.currency}
        onChange={form.setText}
        error={form.error}
        hint={s.promptHint}
      />
      <RateSection {...form.rateProps} />
      <FieldError>{form.rateError}</FieldError>
      {form.preview && ok ? (
        <p aria-live="polite">{t.balances.settle.remaining(form.preview.remaining.length)}</p>
      ) : null}
      <Notice tone="warning" role="alert">
        {form.confirming && ok && s.overTitle}
      </Notice>
      <FieldError>{form.failed && t.balances.settle.saveFailed}</FieldError>
      <div className="button-row">
        <button type="button" className="button button--secondary" onClick={props.onNotYet}>
          {s.notYet}
        </button>
        <button type="submit" className="button" disabled={form.busy}>
          {form.confirming ? s.overYes : s.yes}
        </button>
      </div>
      {form.amount.minor !== null && form.foreign && form.baseMinor !== null ? (
        <p className="field__hint">
          {formatWithBase(form.amount.minor, form.currency, form.baseMinor, props.baseCurrency)}
        </p>
      ) : null}
    </form>
  );
}

/**
 * Who last changed the payee's payment details and when, always shown (D52 fix C). A warning
 * when someone else, or the payee lately, changed them (security review T2).
 */
function ChangeNotice({
  g,
  payeeId,
  change,
}: {
  g: GroupView;
  payeeId: string;
  change: ReturnType<typeof useHandleChange>;
}) {
  if (!change) return null;
  const author =
    (change.authorMemberId === null
      ? undefined
      : g.state.members[change.authorMemberId]?.data.name) ?? s.handlesChangedUnknown;
  const zone = g.state.group?.data.time_zone ?? 'UTC';
  const date = formatShortDate(dateInZone(zone, new Date(change.at)), g.today);
  if (!handleChangeNeedsNotice(change, payeeId, new Date())) {
    return <p className="field__hint">{s.handlesLastChanged(author, date)}</p>;
  }
  return (
    <div role="alert" className="notice notice--error pay__changed">
      <strong>{s.handlesChangedLabel}</strong>{' '}
      <span>{s.handlesChanged(author, date, g.view.nameOf(payeeId))}</span>
    </div>
  );
}

/** Opens in another app or tab: a box with an arrow out of its corner (Lucide external-link). */
function ExternalIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </Icon>
  );
}

/**
 * Every way to pay the payee (in order, the suggested one first and tagged), one card row each:
 * an app link opens the app, bank details open a sheet to copy them, a way that cannot take this
 * payment says why. `iban` is the payee's IBAN, added to Copy all details of a UK account.
 */
function PayWays(props: {
  items: readonly PayItem[];
  suggested: PaymentHandle | null;
  currency: string;
  iban: string | undefined;
  onOpen: () => void;
}) {
  const [open, setOpen] = useState<PayItem | null>(null);
  const rows = (items: readonly PayItem[]) => (
    <Rows>
      {items.map((item) => (
        <WayRow
          key={handleKey(item.handle)}
          item={item}
          currency={props.currency}
          onOpen={props.onOpen}
          onCopy={() => setOpen(item)}
        />
      ))}
    </Rows>
  );
  // The suggested way under its own name, the rest under Other ways (20 Dec pick B).
  const first = props.items.filter((item) => item.handle === props.suggested);
  const rest = props.items.filter((item) => item.handle !== props.suggested);
  return (
    <>
      {first.length === 0 ? (
        <PlainRows>{rows(rest)}</PlainRows>
      ) : (
        <>
          <List id="pay-suggested" title={t.common.suggested}>
            {rows(first)}
          </List>
          {rest.length === 0 ? null : (
            <List id="pay-other" title={s.otherWays}>
              {rows(rest)}
            </List>
          )}
        </>
      )}
      {open === null ? null : (
        <CopySheet item={open} iban={props.iban} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

function WayRow(props: {
  item: PayItem;
  currency: string;
  onOpen: () => void;
  onCopy: () => void;
}) {
  const { handle, option } = props.item;
  const name = t.pay.providers[handle.provider];
  const label = (
    <span className="pay-way__name">
      <HandleLabel handle={handle} kinds={t.pay.providers} />
    </span>
  );
  const lead = <HandleTile provider={handle.provider} />;
  if (!option.ok) {
    const r = s.refusal;
    const why =
      option.reason === 'currency_not_supported'
        ? r.currency_not_supported(name, props.currency)
        : option.reason === 'handle_invalid'
          ? r.handle_invalid(name)
          : r[option.reason];
    return <OpenRow lead={lead} label={label} sub={why} disabled />;
  }
  // The account, the IBAN in groups of four, or the details.
  const value = (
    <span className="pay-way__sub" translate="no">
      {option.kind === 'copy' && option.field === 'iban' ? option.value : shownValue(handle)}
    </span>
  );
  if (option.kind !== 'link')
    return <OpenRow lead={lead} label={label} sub={value} onClick={props.onCopy} />;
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
        {lead}
        <span className="split-line__who">
          <span className="split-line__name">{label}</span>
          <span className="split-line__sub">{value}</span>
        </span>
        <ExternalIcon className="icon more__row-chevron" />
      </a>
    </li>
  );
}

/** The lines of a detail to copy one at a time, and what Copy all details or the EPC copy. */
function linesOf({ handle, option }: PayItem, iban: string | undefined) {
  const u = t.members.ukBank;
  if (!option.ok || option.kind !== 'copy') return null;
  if (option.field === 'uk_bank') {
    const d = readUkBank(option.value);
    if (d === null) return null;
    const rows = [
      [u.name, d.name],
      [u.sortCode, d.sortCode],
      [u.account, d.account],
    ] as const;
    return {
      rows: rows.map(([label, text]) => [label, text, u.copyRow(label)] as const),
      all: ukBankText(d, iban),
      epc: null,
    };
  }
  const name = option.field === 'iban' ? s.copyIban : s.copyDetails;
  return {
    rows: [[t.pay.providers[handle.provider], option.value, name] as const],
    all: null,
    epc: option.epc,
  };
}

function CopySheet(props: { item: PayItem; iban: string | undefined; onClose: () => void }) {
  const u = t.members.ukBank;
  const { handle } = props.item;
  const uid = useId();
  const { rootRef, keepRef, onKeyDown } = useModal(props.onClose, false);
  const [status, setStatus] = useState('');
  const lines = linesOf(props.item, props.iban);
  const copy = (text: string) => {
    navigator.clipboard.writeText(text).then(
      () => setStatus(u.copied),
      () => setStatus(u.copyFailed),
    );
  };
  let extra: ReactNode = null;
  if (lines?.all != null) {
    const all = lines.all;
    extra = (
      <button type="button" className="button button--block" onClick={() => copy(all)}>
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
          onClick={() => copy(epc)}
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
                onClick={() => copy(text)}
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
