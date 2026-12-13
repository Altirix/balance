import { useState, type RefObject } from 'react';
import { PROVIDER_ORDER, type PaymentResult } from '@balance/core';
import { copyText } from '../../features/pay/copy';
import {
  handleChangeNeedsNotice,
  lastHandleChange,
  type HandleChange,
} from '../../features/pay/provenance';
import type { BalanceView } from '../../features/settlements/view';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { AmountField } from '../balances/AmountField';
import { paidAmountText, type PaymentPreview } from '../balances/payment-form';
import { RateSection } from '../expenses/RateSection';
import type { useHandleHistory } from './usePay';

type History = NonNullable<ReturnType<typeof useHandleHistory>>;

interface ChangeNoticeInput {
  history: History | undefined;
  hasHandles: boolean;
  payeeId: string;
  view: BalanceView;
  authorName: (memberId: string) => string | undefined;
  timeZone: string;
  today: string;
}

/** Who last changed the payee's payment details, and when. `check` asks the payer to check them. */
export interface HandleChangeLine {
  text: string;
  check: boolean;
}

/**
 * Who last changed the payee's payment details, always shown (D51 fix C). It is a warning when
 * someone else (or the payee lately) changed them.
 */
export function handleChangeNotice(input: ChangeNoticeInput): HandleChangeLine | null {
  const s = t.pay.screen;
  if (!input.history || !input.hasHandles) return null;
  const change = lastHandleChange(input.history.events, input.history.outbox, input.payeeId);
  if (!change) return null;
  const author = authorOf(change, input.authorName);
  const date = formatShortDate(dateInZone(input.timeZone, new Date(change.at)), input.today);
  if (handleChangeNeedsNotice(change, input.payeeId, new Date())) {
    return { text: s.handlesChanged(author, date, input.view.nameOf(input.payeeId)), check: true };
  }
  return { text: s.handlesLastChanged(author, date), check: false };
}

function authorOf(change: HandleChange, authorName: (memberId: string) => string | undefined) {
  const s = t.pay.screen;
  if (change.authorMemberId === null) return s.handlesChangedUnknown;
  return authorName(change.authorMemberId) ?? s.handlesChangedUnknown;
}

interface WaysSectionProps {
  payeeName: string;
  hasHandles: boolean;
  changeNotice: HandleChangeLine | null;
  /** The payment options, or null while the amount is not valid or the log is read. */
  options: PaymentResult[] | null;
  currency: string;
  opened: boolean;
  onOpen: () => void;
}

/** The payee's payment apps and details for the amount. */
export function WaysSection({
  payeeName,
  hasHandles,
  changeNotice,
  options,
  currency,
  opened,
  onOpen,
}: WaysSectionProps) {
  const s = t.pay.screen;
  return (
    <section aria-labelledby="pay-ways-title" className="card stack">
      <h2 id="pay-ways-title">{s.waysTitle(payeeName)}</h2>
      {hasHandles ? null : <p className="notice">{s.noHandles(payeeName)}</p>}
      {changeNotice?.check === true ? (
        <div role="alert" className="notice notice--error pay__changed">
          <strong>{s.handlesChangedLabel}</strong> <span>{changeNotice.text}</span>
        </div>
      ) : null}
      {changeNotice?.check === false ? <p className="field__hint">{changeNotice.text}</p> : null}
      {options ? (
        <ul className="pay__ways">
          {PROVIDER_ORDER.flatMap((provider) => {
            const option = options.find((o) => o.provider === provider);
            return option
              ? [<Way key={provider} option={option} currency={currency} onOpen={onOpen} />]
              : [];
          })}
        </ul>
      ) : null}
      {opened ? <p className="field__hint">{s.afterOpen}</p> : null}
    </section>
  );
}

export interface PaidPromptProps {
  view: BalanceView;
  currency: string;
  paidText: string;
  /** The paid amount in minor units, or null while it is not valid. */
  paidMinor: number | null;
  paidError: string | null;
  onPaid: (value: string) => void;
  rate: Parameters<typeof RateSection>[0]['rate'];
  manual: string;
  onManual: (value: string) => void;
  manualOpen: boolean;
  onManualOpen: (open: boolean) => void;
  today: string;
  attempted: boolean;
  rateBlocked: boolean;
  foreign: boolean;
  baseMinor: number | null;
  preview: PaymentPreview | null;
  confirming: boolean;
  failed: boolean;
  busy: boolean;
  paidRef: RefObject<HTMLInputElement | null>;
  promptRef: RefObject<HTMLHeadingElement | null>;
  onSubmit: () => void;
  onNotYet: () => void;
}

/** "Mark as paid?": the amount paid, its rate, and the answer. */
export function PaidPrompt(props: PaidPromptProps) {
  const s = t.pay.screen;
  const ok = props.paidMinor !== null;
  return (
    <form
      className="card stack pay__prompt"
      noValidate
      aria-labelledby="pay-prompt-title"
      onSubmit={(e) => {
        e.preventDefault();
        props.onSubmit();
      }}
    >
      <h2 id="pay-prompt-title" ref={props.promptRef} tabIndex={-1}>
        {s.promptTitle}
      </h2>
      <AmountField
        id="pay-paid"
        label={s.paidLabel}
        value={props.paidText}
        currency={props.currency}
        onChange={props.onPaid}
        error={props.paidError}
        hint={s.promptHint}
        inputRef={props.paidRef}
      />
      <RateSection
        id="pay-rate"
        currency={props.currency}
        baseCurrency={props.view.currency}
        rate={props.rate}
        total={props.paidMinor}
        manual={props.manual}
        onManual={props.onManual}
        manualOpen={props.manualOpen}
        onManualOpen={props.onManualOpen}
        today={props.today}
        attempted={props.attempted}
      />
      <PromptNotes {...props} />
      <div className="button-row">
        <button type="button" className="button button--secondary" onClick={props.onNotYet}>
          {s.notYet}
        </button>
        <button type="submit" className="button" disabled={props.busy}>
          {props.confirming ? s.overYes : s.yes}
        </button>
      </div>
      {ok && props.foreign && props.baseMinor !== null ? (
        <p className="field__hint">
          {paidAmountText(props.paidMinor as number, props.currency, props.baseMinor, props.view)}
        </p>
      ) : null}
    </form>
  );
}

/** The rate alert, what is left to pay, the overpayment warning and the save failure. */
function PromptNotes({
  paidMinor,
  attempted,
  rateBlocked,
  preview,
  confirming,
  failed,
}: PaidPromptProps) {
  const s = t.pay.screen;
  const ok = paidMinor !== null;
  return (
    <>
      {attempted && rateBlocked && ok ? (
        <p role="alert" className="field__error">
          {t.currency.settle.needsRate}
        </p>
      ) : null}
      {preview && ok ? (
        <p aria-live="polite">{t.balances.settle.remaining(preview.remaining.length)}</p>
      ) : null}
      {confirming && ok ? (
        <p role="alert" className="warning">
          {s.overTitle}
        </p>
      ) : null}
      {failed ? (
        <p role="alert" className="field__error">
          {s.saveFailed}
        </p>
      ) : null}
    </>
  );
}

type Refused = Extract<PaymentResult, { ok: false }>;

/** Why a payment app cannot take this payment. */
function refusalText(reason: Refused['reason'], name: string, currency: string): string {
  const r = t.pay.screen.refusal;
  switch (reason) {
    case 'currency_not_supported':
      return r.currency_not_supported(name, currency);
    case 'handle_invalid':
      return r.handle_invalid(name);
    case 'currency_unknown':
      return r.currency_unknown;
    default:
      return r.amount_invalid;
  }
}

type CopyState = 'idle' | 'copied' | 'failed';

function copyStatus(state: CopyState): string {
  const s = t.pay.screen;
  if (state === 'copied') return s.copied;
  return state === 'failed' ? s.copyFailed : '';
}

interface WayProps {
  option: PaymentResult;
  currency: string;
  onOpen: () => void;
}

function Way({ option, currency, onOpen }: WayProps) {
  const s = t.pay.screen;
  const name = t.pay.providers[option.provider];

  if (!option.ok) {
    return (
      <li className="pay__way" data-provider={option.provider}>
        <p className="field__hint">{refusalText(option.reason, name, currency)}</p>
      </li>
    );
  }
  if (option.kind === 'link') {
    return (
      <li className="pay__way" data-provider={option.provider}>
        <a
          className="button button--block"
          href={option.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={onOpen}
        >
          {s.open(name)}
        </a>
        <p className="field__hint">{s.openHint(name)}</p>
      </li>
    );
  }
  return <DetailsWay option={option} name={name} />;
}

type CopyWay = Extract<PaymentResult, { kind: 'copy' }>;

/** Bank or account details to copy, with an EPC QR text when there is one. */
function DetailsWay({ option, name }: { option: CopyWay; name: string }) {
  const s = t.pay.screen;
  const [state, setState] = useState<CopyState>('idle');

  async function copy(text: string) {
    setState((await copyText(text)) ? 'copied' : 'failed');
  }

  return (
    <li className="pay__way" data-provider={option.provider}>
      <p className="pay__details" data-testid={`pay-${option.provider}`}>
        <span className="field__label">{name}</span> <code>{option.value}</code>
      </p>
      <div className="button-row">
        <button
          type="button"
          className="button button--secondary"
          onClick={() => void copy(option.value)}
        >
          {option.field === 'iban' ? s.copyIban : s.copyDetails}
        </button>
        {option.epc !== null ? (
          <button
            type="button"
            className="button button--secondary"
            onClick={() => void copy(option.epc as string)}
          >
            {s.copyEpc}
          </button>
        ) : null}
      </div>
      {option.epc !== null ? <p className="field__hint">{s.epcHint}</p> : null}
      <p role="status" className="field__hint">
        {copyStatus(state)}
      </p>
    </li>
  );
}
