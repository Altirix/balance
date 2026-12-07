import { useEffect, useMemo, useRef, useState } from 'react';
import { PROVIDER_ORDER, paymentOptions, type PaymentResult } from '@balance/core';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import type { GroupRow } from '../../db/schema';
import { formatAmount as formatMoneyText } from '../../features/currency/format';
import { useGroupState } from '../../features/expenses/state';
import { copyText } from '../../features/pay/copy';
import { handleChangeNeedsNotice, lastHandleChange } from '../../features/pay/provenance';
import { useForeignPayment } from '../../features/settlements/foreign';
import { recordSettlement, todayOf } from '../../features/settlements/actions';
import { amountFieldText, formatAmount, parseAmountField } from '../../features/settlements/money';
import { previewPayment } from '../../features/settlements/preview';
import { buildBalanceView, type BalanceView } from '../../features/settlements/view';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { loadEvents, loadOutbox } from '../../group/local';
import { useGroupSession } from '../../group/session';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { AmountField } from '../balances/AmountField';
import { amountError } from '../balances/amount-error';
import { RateSection } from '../expenses/RateSection';
import '../../styles/balances.css';
import '../../styles/pay.css';
import { navigateUp } from '../../features/navigation/up';

/** Pay: choose a payment app for a suggested transfer, then "Mark as paid?" (F11, F12, D22). */
export function Pay() {
  const session = useGroupSession();
  if (session.status !== 'ready') return <Loading />;
  return <PayBody group={session.group} memberId={session.memberId} />;
}

function Loading() {
  return (
    <section aria-labelledby="screen-title">
      <PageHeader title={t.pay.screen.title} backTo="/group" backLabel={t.pay.screen.back} />
    </section>
  );
}

function PayBody({ group, memberId }: { group: GroupRow; memberId: string }) {
  const state = useGroupState(group.group_id);
  const view = useMemo(() => (state ? buildBalanceView(state, memberId) : null), [state, memberId]);
  if (!state || !view) return <Loading />;
  return <PayForm group={group} memberId={memberId} view={view} state={state} />;
}

type State = NonNullable<ReturnType<typeof useGroupState>>;

interface PayFormProps {
  group: GroupRow;
  memberId: string;
  view: BalanceView;
  state: State;
}

function PayForm({ group, memberId, view, state }: PayFormProps) {
  const s = t.pay.screen;
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const memberIds = view.rows.map((r) => r.memberId);
  const known = from !== to && memberIds.includes(from) && memberIds.includes(to);
  const suggested = view.transfers.find((x) => x.from === from && x.to === to);

  const [sendTyped, setSendTyped] = useState<string | null>(null);
  const [currency, setCurrency] = useState(view.currency);
  const [opened, setOpened] = useState(false);
  const [asking, setAsking] = useState(false);
  const [paidTyped, setPaidTyped] = useState<string | null>(null);
  const [manual, setManual] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const paidRef = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLHeadingElement>(null);

  // The amount of the link follows the suggested transfer until the member types.
  const sendText =
    sendTyped ??
    (suggested && currency === view.currency
      ? amountFieldText(suggested.amount, view.currency)
      : '');
  const send = parseAmountField(sendText, currency);
  const paidText = paidTyped ?? sendText;
  const paid = parseAmountField(paidText, currency);

  // After the member opens a payment app, the prompt shows when this page is visible again.
  useEffect(() => {
    if (!opened) return;
    const back = () => {
      if (document.visibilityState === 'visible') setAsking(true);
    };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => {
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('focus', back);
    };
  }, [opened]);

  useEffect(() => {
    if (asking) promptRef.current?.focus();
  }, [asking]);

  const today = todayOf(state);
  // Who last changed the payee's payment details, and when (security review T2). Undefined while
  // the log is read; the payment options wait for it, so the notice is never missed.
  const history = useLiveQuery(
    async () => {
      const [events, outbox] = await Promise.all([
        loadEvents(group.group_id),
        loadOutbox(group.group_id),
      ]);
      return { events, outbox };
    },
    [group.group_id],
    undefined,
  );
  const { rate, rateReady, foreign, baseMinor, rateBlocked } = useForeignPayment({
    minor: paid.ok ? paid.minor : null,
    currency,
    baseCurrency: view.currency,
    date: today,
    manual,
  });

  if (!known) {
    return (
      <section aria-labelledby="screen-title" className="settle pay">
        <PageHeader title={s.title} backTo="/group" backLabel={s.back} />
        <p className="notice notice--info">{s.noTransfer}</p>
      </section>
    );
  }

  const nameOf = view.nameOf;
  const payee = state.members[to];
  const handles = payee?.data.payment_handles ?? [];
  const options: PaymentResult[] = send.ok
    ? paymentOptions(handles, {
        amount: send.minor,
        currency,
        note: s.linkNote,
        payeeName: nameOf(to),
      })
    : [];
  const change =
    history && handles.length > 0 ? lastHandleChange(history.events, history.outbox, to) : null;
  const changeNotice =
    change && handleChangeNeedsNotice(change, to, new Date())
      ? s.handlesChanged(
          change.authorMemberId === null
            ? s.handlesChangedUnknown
            : (state.members[change.authorMemberId]?.data.name ?? s.handlesChangedUnknown),
          formatShortDate(
            dateInZone(state.group?.data.time_zone ?? 'UTC', new Date(change.at)),
            today,
          ),
          nameOf(to),
        )
      : null;
  const sendError = sendTyped !== null ? amountError(send, currency) : null;
  const paidError = attempted || paidTyped !== null ? amountError(paid, currency) : null;

  const preview =
    baseMinor !== null && baseMinor > 0
      ? previewPayment(view.balances, { from, to, amount: baseMinor })
      : null;
  const over = preview ? preview.overpayment.fromOverpays || preview.overpayment.toOverpaid : false;

  async function save() {
    if (!paid.ok || baseMinor === null || baseMinor <= 0) return;
    setBusy(true);
    setFailed(false);
    try {
      await recordSettlement(
        { state, groupId: group.group_id, memberId },
        {
          from,
          to,
          amount: paid.minor,
          ...(foreign && rateReady !== null
            ? { foreign: { currency, rate: rateReady, baseAmount: baseMinor } }
            : {}),
        },
      );
      navigateUp(navigate, '/group');
    } catch {
      setFailed(true);
      setConfirming(false);
      setBusy(false);
    }
  }

  function markPaid() {
    setAttempted(true);
    if (!paid.ok) {
      paidRef.current?.focus();
      return;
    }
    if (rateBlocked || baseMinor === null || baseMinor <= 0) {
      document.getElementById('pay-rate-own')?.focus();
      return;
    }
    if (over && !confirming) {
      setConfirming(true);
      return;
    }
    void save();
  }

  return (
    <section aria-labelledby="screen-title" className="settle pay">
      <PageHeader title={s.title} backTo="/group" backLabel={s.back} />

      <div className="card stack">
        <div>
          <h2 className="settle__pair">{s.pays(nameOf(from), nameOf(to))}</h2>
          <p className="field__hint">
            {suggested ? s.suggested(formatAmount(suggested.amount, view.currency)) : null}
          </p>
        </div>
        <AmountField
          id="pay-amount"
          label={s.amountLabel}
          value={sendText}
          currency={currency}
          onChange={(value) => {
            setSendTyped(value);
            setPaidTyped(null);
          }}
          error={sendError}
          hint={s.amountHint}
        />
        <div className="field">
          <CurrencyPicker
            id="pay-currency"
            label={t.currency.settle.currency}
            value={currency}
            onChange={(code) => {
              setCurrency(code);
              setSendTyped(null);
              setPaidTyped(null);
              setManual('');
              setManualOpen(false);
              setConfirming(false);
            }}
          />
        </div>
      </div>

      <section aria-labelledby="pay-ways-title" className="card stack">
        <h2 id="pay-ways-title">{s.waysTitle(nameOf(to))}</h2>
        {handles.length === 0 ? <p className="notice">{s.noHandles(nameOf(to))}</p> : null}
        {changeNotice !== null ? (
          <div role="alert" className="notice notice--error pay__changed">
            <strong>{s.handlesChangedLabel}</strong> <span>{changeNotice}</span>
          </div>
        ) : null}
        {send.ok && history ? (
          <ul className="pay__ways">
            {PROVIDER_ORDER.flatMap((provider) => {
              const option = options.find((o) => o.provider === provider);
              return option
                ? [
                    <Way
                      key={provider}
                      option={option}
                      currency={currency}
                      onOpen={() => setOpened(true)}
                    />,
                  ]
                : [];
            })}
          </ul>
        ) : null}
        {opened ? <p className="field__hint">{s.afterOpen}</p> : null}
      </section>

      {asking ? (
        <form
          className="card stack pay__prompt"
          noValidate
          aria-labelledby="pay-prompt-title"
          onSubmit={(e) => {
            e.preventDefault();
            markPaid();
          }}
        >
          <h2 id="pay-prompt-title" ref={promptRef} tabIndex={-1}>
            {s.promptTitle}
          </h2>
          <AmountField
            id="pay-paid"
            label={s.paidLabel}
            value={paidText}
            currency={currency}
            onChange={(value) => {
              setPaidTyped(value);
              setConfirming(false);
            }}
            error={paidError}
            hint={s.promptHint}
            inputRef={paidRef}
          />
          <RateSection
            id="pay-rate"
            currency={currency}
            baseCurrency={view.currency}
            rate={rate}
            total={paid.ok ? paid.minor : null}
            manual={manual}
            onManual={(value) => {
              setManual(value);
              setConfirming(false);
            }}
            manualOpen={manualOpen}
            onManualOpen={setManualOpen}
            today={today}
            attempted={attempted}
          />
          {attempted && rateBlocked && paid.ok ? (
            <p role="alert" className="field__error">
              {t.currency.settle.needsRate}
            </p>
          ) : null}
          {preview && paid.ok ? (
            <p aria-live="polite">{t.balances.settle.remaining(preview.remaining.length)}</p>
          ) : null}
          {confirming && paid.ok ? (
            <p role="alert" className="warning">
              {s.overTitle}
            </p>
          ) : null}
          {failed ? (
            <p role="alert" className="field__error">
              {s.saveFailed}
            </p>
          ) : null}
          <div className="button-row">
            <button
              type="button"
              className="button button--secondary"
              onClick={() => {
                setAsking(false);
                setConfirming(false);
              }}
            >
              {s.notYet}
            </button>
            <button type="submit" className="button" disabled={busy}>
              {confirming ? s.overYes : s.yes}
            </button>
          </div>
          {paid.ok && foreign && baseMinor !== null ? (
            <p className="field__hint">
              {`${formatMoneyText(paid.minor, currency)} (${formatAmount(baseMinor, view.currency)})`}
            </p>
          ) : null}
        </form>
      ) : (
        <div className="settle__actions">
          <button type="button" className="button button--block" onClick={() => setAsking(true)}>
            {s.markPaid}
          </button>
        </div>
      )}
    </section>
  );
}

interface WayProps {
  option: PaymentResult;
  currency: string;
  onOpen: () => void;
}

function Way({ option, currency, onOpen }: WayProps) {
  const s = t.pay.screen;
  const name = t.pay.providers[option.provider];
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

  async function copy(text: string) {
    setState((await copyText(text)) ? 'copied' : 'failed');
  }

  if (!option.ok) {
    const reason = option.reason;
    return (
      <li className="pay__way" data-provider={option.provider}>
        <p className="field__hint">
          {reason === 'currency_not_supported'
            ? s.refusal.currency_not_supported(name, currency)
            : reason === 'handle_invalid'
              ? s.refusal.handle_invalid(name)
              : reason === 'currency_unknown'
                ? s.refusal.currency_unknown
                : s.refusal.amount_invalid}
        </p>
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
  const isIban = option.field === 'iban';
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
          {isIban ? s.copyIban : s.copyDetails}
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
        {state === 'copied' ? s.copied : state === 'failed' ? s.copyFailed : ''}
      </p>
    </li>
  );
}
