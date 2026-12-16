import { useMemo, useRef, useState } from 'react';
import { paymentOptions, type PaymentResult } from '@balance/core';
import { useNavigate, useSearchParams } from '../../app/router';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import type { GroupRow } from '../../db/schema';
import { useGroupState } from '../../features/expenses/state';
import { useForeignPayment } from '../../features/settlements/foreign';
import { recordSettlement, todayOf } from '../../features/settlements/actions';
import { formatAmount, parseAmountField } from '../../features/settlements/money';
import { buildBalanceView, type BalanceView } from '../../features/settlements/view';
import { useGroupSession } from '../../group/session';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { AmountField } from '../balances/AmountField';
import { amountError } from '../balances/amount-error';
import { followedText, markPaidStep, overpays, previewOf } from '../balances/payment-form';
import { PaidPrompt, WaysSection, handleChangeNotice } from './PayParts';
import { useAskOnReturn, useHandleHistory } from './usePay';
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
      <PageHeader title={t.pay.screen.title} backTo="/group" backLabel={t.common.backToBalances} />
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
  const sendText = followedText(sendTyped, suggested, currency, view);
  const send = parseAmountField(sendText, currency);
  const paidText = paidTyped ?? sendText;
  const paid = parseAmountField(paidText, currency);
  const paidMinor = paid.ok ? paid.minor : null;

  useAskOnReturn(opened, asking, setAsking, promptRef);

  const today = todayOf(state);
  const history = useHandleHistory(group.group_id);
  const { rate, rateReady, foreign, baseMinor, rateBlocked } = useForeignPayment({
    minor: paidMinor,
    currency,
    baseCurrency: view.currency,
    date: today,
    manual,
  });

  if (!known) {
    return (
      <section aria-labelledby="screen-title" className="settle pay">
        <PageHeader title={s.title} backTo="/group" backLabel={t.common.backToBalances} />
        <p className="notice notice--info">{s.noTransfer}</p>
      </section>
    );
  }

  const nameOf = view.nameOf;
  const handles = state.members[to]?.data.payment_handles ?? [];
  const options: PaymentResult[] = send.ok
    ? paymentOptions(handles, {
        amount: send.minor,
        currency,
        note: s.linkNote,
        payeeName: nameOf(to),
      })
    : [];
  const changeNotice = handleChangeNotice({
    history,
    hasHandles: handles.length > 0,
    payeeId: to,
    view,
    authorName: (id) => state.members[id]?.data.name,
    timeZone: state.group?.data.time_zone ?? 'UTC',
    today,
  });
  const sendError = sendTyped !== null ? amountError(send, currency) : null;
  const paidError = attempted || paidTyped !== null ? amountError(paid, currency) : null;

  const preview = previewOf(view, from, to, baseMinor);
  const over = overpays(preview);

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
    const step = markPaidStep({ amountOk: paid.ok, rateBlocked, baseMinor, over, confirming });
    if (step === 'amount') paidRef.current?.focus();
    else if (step === 'rate') document.getElementById('pay-rate-own')?.focus();
    else if (step === 'confirm') setConfirming(true);
    else void save();
  }

  return (
    <section aria-labelledby="screen-title" className="settle pay">
      <PageHeader title={s.title} backTo="/group" backLabel={t.common.backToBalances} />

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

      <WaysSection
        payeeName={nameOf(to)}
        hasHandles={handles.length > 0}
        changeNotice={changeNotice}
        options={send.ok && history ? options : null}
        currency={currency}
        opened={opened}
        onOpen={() => setOpened(true)}
      />

      {asking ? (
        <PaidPrompt
          view={view}
          currency={currency}
          paidText={paidText}
          paidMinor={paidMinor}
          paidError={paidError}
          onPaid={(value) => {
            setPaidTyped(value);
            setConfirming(false);
          }}
          rate={rate}
          manual={manual}
          onManual={(value) => {
            setManual(value);
            setConfirming(false);
          }}
          manualOpen={manualOpen}
          onManualOpen={setManualOpen}
          today={today}
          attempted={attempted}
          rateBlocked={rateBlocked}
          foreign={foreign}
          baseMinor={baseMinor}
          preview={preview}
          confirming={confirming}
          failed={failed}
          busy={busy}
          paidRef={paidRef}
          promptRef={promptRef}
          onSubmit={markPaid}
          onNotYet={() => {
            setAsking(false);
            setConfirming(false);
          }}
        />
      ) : (
        <div className="settle__actions">
          <button type="button" className="button button--block" onClick={() => setAsking(true)}>
            {t.common.markAsPaid}
          </button>
        </div>
      )}
    </section>
  );
}
