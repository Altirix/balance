import { useState, type Ref } from 'react';
import { currencyExponent } from '@balance/core';
import { currencySymbol, formatWithBase } from '../../features/currency/format';
import { baseTotalOf } from '../../features/currency/rate-text';
import { useDraftRate } from '../../features/currency/use-rate';
import { saveSettlement } from '../../features/settlements/actions';
import type { GroupView } from '../../features/settlements/group-view';
import { previewPayment, readAmount, type AmountProblem } from '../../features/settlements/model';
import { t } from '../../i18n';
import { focusField } from './fields';

/*
 * The payment form of Settle up and Pay: the amount field, its message, and the state of
 * "Mark as paid".
 */

/** The message beside an amount field, or null when the amount is fine. */
export function amountError(problem: AmountProblem | null, currency: string): string | null {
  const s = t.balances.settle;
  if (problem === null) return null;
  if (problem === 'precision') return s.amountErrorPrecision(currencyExponent(currency));
  return problem === 'range' ? s.amountErrorTooLarge : t.common.amountErrorEmpty;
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
 * Where "Mark as paid" stands: `fresh` until the first try, `checked` once the problems show,
 * `confirming` while it asks about an overpayment, `saving` (from the question or not). A failed
 * save goes back to `checked` and says so until the next save.
 */
interface Submission {
  step: 'fresh' | 'checked' | 'confirming' | 'saving' | 'saving-confirmed';
  failed: boolean;
}

/** Any change of the payment answers the overpayment question with "not this". */
const unconfirmed = (s: Submission): Submission =>
  s.step === 'confirming'
    ? { ...s, step: 'checked' }
    : s.step === 'saving-confirmed'
      ? { ...s, step: 'saving' }
      : s;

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
  const [submission, setSubmission] = useState<Submission>({ step: 'fresh', failed: false });
  const { step } = submission;
  const attempted = step !== 'fresh';
  const confirming = step === 'confirming' || step === 'saving-confirmed';
  const busy = step === 'saving' || step === 'saving-confirmed';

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
  const unconfirm = () => setSubmission(unconfirmed);

  async function submit() {
    if (amount.minor === null || samePair || baseMinor === null || baseMinor <= 0) return;
    setSubmission({ step: confirming ? 'saving-confirmed' : 'saving', failed: false });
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
      setSubmission({ step: 'checked', failed: true });
    }
  }

  const over = confirming && amount.minor !== null && baseMinor !== null ? preview?.over : null;
  return {
    currency,
    text,
    amount,
    /** Why the payment waits for a rate, once "Mark as paid" was tried. */
    rateError:
      attempted && rateBlocked && amount.minor !== null ? t.currency.settle.needsRate : null,
    /** The overpayment being asked about, and the amount as "€20.00 (£17.21)". */
    overConfirm:
      over == null || amount.minor === null || baseMinor === null
        ? null
        : { over, amount: formatWithBase(amount.minor, currency, baseMinor, base) },
    error: typed !== null || attempted ? amountError(amount.problem, currency) : null,
    foreign,
    baseMinor,
    rateBlocked,
    preview,
    confirming,
    failed: submission.failed,
    busy,
    attempted,
    /** What the member typed; null follows the suggested amount again. */
    setText(value: string | null) {
      setTyped(value);
      unconfirm();
    },
    setCurrency(code: string) {
      setCurrencyState(code);
      setTyped(null);
      setManual('');
      setManualOpen(false);
      unconfirm();
    },
    cancelConfirm: unconfirm,
    /** Saves, after the overpayment question. A failure shows in the form. */
    save: () => {
      submit().catch(() => undefined);
    },
    /** "Mark as paid" in `form`: shows the problems, or asks about an overpayment, or saves. */
    markPaid(form: HTMLFormElement) {
      if (!attempted) setSubmission((s) => ({ ...s, step: 'checked' }));
      if (amount.minor === null || samePair) focusField(form, `${id}-amount`);
      else if (rateBlocked || baseMinor === null || baseMinor <= 0)
        focusField(form, `${id}-rate-own`);
      else if (preview?.over && !confirming) setSubmission((s) => ({ ...s, step: 'confirming' }));
      else submit().catch(() => undefined);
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
        unconfirm();
      },
      manualOpen,
      onManualOpen: setManualOpen,
      today: g.today,
      attempted,
    },
  };
}

export type PaymentForm = ReturnType<typeof usePaymentForm>;
