import { useMemo, useState, type Ref } from 'react';
import { currencyExponent, type ProjectionState, type Transfer } from '@balance/core';
import { Link } from '../../app/router';
import { CheckIcon, ChevronRightIcon } from '../../components/icons';
import type { GroupRow } from '../../db/schema';
import { currencySymbol, formatAmount } from '../../features/currency/format';
import { baseTotalOf } from '../../features/currency/rate-text';
import { useDraftRate } from '../../features/currency/use-rate';
import { useGroupState } from '../../features/expenses/state';
import { saveSettlement } from '../../features/settlements/actions';
import {
  buildBalanceView,
  previewPayment,
  readAmount,
  type AmountProblem,
  type BalanceView,
} from '../../features/settlements/model';
import { todayOf } from '../../group/events';
import type { Who } from '../../group/queue';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';

/** The Expenses search that lists every payment: "All payments" and "View payments" open it. */
export const ALL_PAYMENTS = { to: '/expenses', state: { query: 'is:payment' } } as const;

/** What every screen of the slice reads: the group, me, its state and its balances. */
export interface GroupView {
  group: GroupRow;
  who: Who;
  state: ProjectionState;
  view: BalanceView;
  today: string;
}

/** The group view, or null while the session or the state loads. */
export function useGroupView(): GroupView | null {
  const session = useGroupSession();
  const ready = session.status === 'ready' ? session : null;
  const state = useGroupState(ready?.group.group_id);
  const memberId = ready?.memberId ?? '';
  const view = useMemo(() => state && buildBalanceView(state, memberId), [state, memberId]);
  if (ready === null || !state || !view) return null;
  const who = { groupId: ready.group.group_id, memberId };
  return { group: ready.group, who, state, view, today: todayOf(state) };
}

export const settlePath = (x: Transfer, page = 'settle') =>
  `/group/${page}?${new URLSearchParams({ from: x.from, to: x.to }).toString()}`;

/** The message beside an amount field, or null when the amount is fine. */
export function amountError(problem: AmountProblem | null, currency: string): string | null {
  const s = t.balances.settle;
  if (problem === null) return null;
  if (problem === 'precision') return s.amountErrorPrecision(currencyExponent(currency));
  return problem === 'range' ? s.amountErrorTooLarge : t.common.amountErrorEmpty;
}

/**
 * One transfer of mine on a transfers card (boards Main, PersonSeveral): "You → Ines" with the
 * amount and a round button, a chevron to pay or a tick to mark it received.
 */
export function MyTransfer(props: {
  x: Transfer;
  view: BalanceView;
  meId: string;
  to: string;
  state?: unknown;
}) {
  const b = t.balances;
  const { x, view } = props;
  const pays = x.from === props.meId;
  const amount = formatAmount(x.amount, view.currency);
  return (
    <Link
      className="your-transfers__row"
      to={props.to}
      state={props.state}
      aria-label={
        pays ? b.payLabel(view.nameOf(x.to), amount) : b.receiveLabel(amount, view.nameOf(x.from))
      }
    >
      <span className="your-transfers__route">
        {pays ? b.routeFromYou(view.nameOf(x.to)) : b.routeToYou(view.nameOf(x.from))}
      </span>
      <span className="your-transfers__amount">{amount}</span>
      <span className="round-go" data-kind={pays ? 'pay' : 'receive'} aria-hidden="true">
        {pays ? <ChevronRightIcon /> : <CheckIcon />}
      </span>
    </Link>
  );
}

/** A muted line for a transfer between others, or a link to more of them. */
export function OtherLine(props: { text: string; to: string; state?: unknown }) {
  return (
    <Link className="your-transfers__other" to={props.to} state={props.state}>
      <span>{props.text}</span>
      <ChevronRightIcon />
    </Link>
  );
}

interface AmountFieldProps {
  id: string;
  label: string;
  value: string;
  currency: string;
  onChange: (value: string) => void;
  error?: string | null;
  hint?: string;
  inputRef?: Ref<HTMLInputElement>;
}

/** Money input of Pay and a payment: currency symbol before the value, "edit" after it. */
export function AmountField({ id, error, hint, ...props }: AmountFieldProps) {
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ');
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {props.label}
      </label>
      <div className="amount-field">
        <span className="amount-field__symbol" aria-hidden="true">
          {currencySymbol(props.currency)}
        </span>
        <input
          id={id}
          ref={props.inputRef}
          className="input amount-field__input"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={props.value}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          onChange={(e) => props.onChange(e.target.value)}
        />
        <span className="amount-field__edit" aria-hidden="true">
          {t.balances.settle.amountEdit}
        </span>
      </div>
      {hint ? (
        <p id={`${id}-hint`} className="field__hint">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="field__error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

interface PaymentFormInput {
  g: GroupView;
  from: string;
  to: string;
  /** Id prefix of the fields: the amount is `<id>-amount`, the own rate `<id>-rate-own`. */
  id: string;
  /** The amount text until the member types, for a currency. */
  followed: (currency: string) => string;
  /** A fixed ID for the new payment, when photos already name it. */
  paymentId?: string;
  onSaved: () => Promise<void> | void;
}

/**
 * The state of a payment form, shared by Settle up and Pay: the amount, its currency and rate
 * (F04, docs/04 section 5.1), the preview, and the steps of "Mark as paid": focus the amount or
 * the rate, ask once about an overpayment, then save.
 */
export function usePaymentForm({
  g,
  from,
  to,
  id,
  followed,
  paymentId,
  onSaved,
}: PaymentFormInput) {
  const base = g.view.currency;
  const [currency, setCurrencyState] = useState(base);
  const [typed, setTyped] = useState<string | null>(null);
  const [manual, setManual] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const text = typed ?? followed(currency);
  const amount = readAmount(text, currency);
  const rate = useDraftRate({ date: g.today, currency, baseCurrency: base, manual });
  const foreign = currency !== base;
  const ready = rate.status === 'ready' ? rate : null;
  const converted =
    amount.minor === null || !foreign || ready === null
      ? null
      : baseTotalOf(amount.minor, ready.rate, currency, base);
  const baseMinor = foreign ? (converted?.ok === true ? converted.amount : null) : amount.minor;
  const rateBlocked = foreign && (ready === null || converted?.ok === false);
  const preview = previewPayment(g.view.balances, from, to, baseMinor);
  const samePair = from === to || from === '' || to === '';

  async function save() {
    if (amount.minor === null || samePair || baseMinor === null || baseMinor <= 0) return;
    setBusy(true);
    setFailed(false);
    try {
      const foreignPart =
        foreign && ready ? { currency, rate: ready, baseAmount: baseMinor } : null;
      await saveSettlement(g.who, {
        kind: 'created',
        ...(paymentId === undefined ? {} : { id: paymentId }),
        from,
        to,
        amount: amount.minor,
        ...(foreignPart === null ? {} : { foreign: foreignPart }),
      });
      await onSaved();
    } catch {
      setFailed(true);
      setConfirming(false);
      setBusy(false);
    }
  }

  return {
    currency,
    text,
    amount,
    error: typed !== null || attempted ? amountError(amount.problem, currency) : null,
    foreign,
    baseMinor,
    rateBlocked,
    preview,
    confirming,
    failed,
    busy,
    attempted,
    /** What the member typed; null follows the suggested amount again. */
    setText(value: string | null) {
      setTyped(value);
      setConfirming(false);
    },
    setCurrency(code: string) {
      setCurrencyState(code);
      setTyped(null);
      setManual('');
      setManualOpen(false);
      setConfirming(false);
    },
    cancelConfirm: () => setConfirming(false),
    save,
    markPaid() {
      setAttempted(true);
      const focus = (field: string) => document.getElementById(`${id}-${field}`)?.focus();
      if (amount.minor === null || samePair) focus('amount');
      else if (rateBlocked || baseMinor === null || baseMinor <= 0) focus('rate-own');
      else if (preview?.over && !confirming) setConfirming(true);
      else void save();
    },
    rateProps: {
      id: `${id}-rate`,
      currency,
      baseCurrency: base,
      rate,
      total: amount.minor,
      manual,
      onManual: (value: string) => {
        setManual(value);
        setConfirming(false);
      },
      manualOpen,
      onManualOpen: setManualOpen,
      today: g.today,
      attempted,
    },
  };
}

export type PaymentForm = ReturnType<typeof usePaymentForm>;
