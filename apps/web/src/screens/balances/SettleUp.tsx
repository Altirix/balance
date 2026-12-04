import { useMemo, useRef, useState } from 'react';
import { newId } from '@balance/schema';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { GroupRow } from '../../db/schema';
import { useGroupState } from '../../features/expenses/state';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { formatAmount as formatMoneyText } from '../../features/currency/format';
import { baseTotalOf } from '../../features/currency/rate-text';
import { useDraftRate } from '../../features/currency/use-rate';
import { recordSettlement, todayOf } from '../../features/settlements/actions';
import {
  amountFieldText,
  formatAmount,
  formatSigned,
  parseAmountField,
} from '../../features/settlements/money';
import { previewPayment } from '../../features/settlements/preview';
import { buildBalanceView, type BalanceView } from '../../features/settlements/view';
import { releaseDrafts } from '../../features/attachments/local';
import { kickUploads } from '../../features/attachments/queue';
import { getDb } from '../../db/schema';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { AmountField } from './AmountField';
import { amountError } from './amount-error';
import { RateSection } from '../expenses/RateSection';
import { PhotoSection } from '../attachments/PhotoSection';
import '../../styles/balances.css';

/** Settle up: pick or confirm who pays whom, set the amount (partial is fine), mark as paid. */
export function SettleUp() {
  const session = useGroupSession();
  if (session.status !== 'ready') {
    return (
      <section aria-labelledby="screen-title">
        <h1 id="screen-title">{t.balances.settle.title}</h1>
      </section>
    );
  }
  return <SettleBody group={session.group} memberId={session.memberId} />;
}

function SettleBody({ group, memberId }: { group: GroupRow; memberId: string }) {
  const state = useGroupState(group.group_id);
  const view = useMemo(() => (state ? buildBalanceView(state, memberId) : null), [state, memberId]);
  if (!state || !view) {
    return (
      <section aria-labelledby="screen-title">
        <h1 id="screen-title">{t.balances.settle.title}</h1>
      </section>
    );
  }
  return <SettleForm group={group} memberId={memberId} view={view} state={state} />;
}

type State = NonNullable<ReturnType<typeof useGroupState>>;

interface SettleFormProps {
  group: GroupRow;
  memberId: string;
  view: BalanceView;
  state: State;
}

function SettleForm({ group, memberId, view, state }: SettleFormProps) {
  const s = t.balances.settle;
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const memberIds = view.rows.map((r) => r.memberId);

  // Start from the transfer card (query), else from my first suggested transfer.
  const fromParam = params.get('from');
  const toParam = params.get('to');
  const fixed =
    fromParam !== null &&
    toParam !== null &&
    fromParam !== toParam &&
    memberIds.includes(fromParam) &&
    memberIds.includes(toParam);
  const first = view.transfers[0];
  const [payer, setPayer] = useState(
    fixed ? fromParam : (first?.from ?? (memberIds.includes(memberId) ? memberId : '')),
  );
  const [receiver, setReceiver] = useState(
    fixed ? toParam : (first?.to ?? memberIds.find((id) => id !== (first?.from ?? memberId)) ?? ''),
  );
  const [typed, setTyped] = useState<string | null>(null);
  // The currency of the payment. Balances stay in the group currency (docs/04 section 5.1).
  const [currency, setCurrency] = useState(view.currency);
  const [manual, setManual] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  // A new payment has its ID from the start, so photos picked in the form can name their owner.
  const [photoOwnerId] = useState(() => newId());
  const inputRef = useRef<HTMLInputElement>(null);

  const suggested = view.transfers.find((x) => x.from === payer && x.to === receiver);
  // Until the member types, the field follows the suggested transfer for the chosen pair.
  const foreign = currency !== view.currency;
  const text =
    typed ?? (suggested && !foreign ? amountFieldText(suggested.amount, view.currency) : '');
  const result = parseAmountField(text, currency);
  const samePair = payer === receiver || payer === '' || receiver === '';
  const error = typed !== null || attempted ? amountError(result, currency) : null;

  const today = todayOf(state);
  const rate = useDraftRate({ date: today, currency, baseCurrency: view.currency, manual });
  const rateReady = rate.status === 'ready' ? rate : null;
  // The payment in base minor units, which the balances use.
  const base = !result.ok
    ? null
    : !foreign
      ? ({ ok: true, amount: result.minor } as const)
      : rateReady === null
        ? null
        : baseTotalOf(result.minor, rateReady.rate, currency, view.currency);
  const baseMinor = base?.ok === true ? base.amount : null;
  const rateBlocked = foreign && (rateReady === null || (base !== null && !base.ok));

  const preview =
    baseMinor !== null && baseMinor > 0 && !samePair
      ? previewPayment(view.balances, { from: payer, to: receiver, amount: baseMinor })
      : null;
  const over = preview ? preview.overpayment.fromOverpays || preview.overpayment.toOverpaid : false;
  const others = view.transfers.filter((x) => x.from !== payer || x.to !== receiver);

  async function save() {
    if (!result.ok || samePair || baseMinor === null || baseMinor <= 0) return;
    setBusy(true);
    setFailed(false);
    try {
      await recordSettlement(
        { state, groupId: group.group_id, memberId },
        {
          from: payer,
          to: receiver,
          amount: result.minor,
          ...(foreign && rateReady !== null
            ? { foreign: { currency, rate: rateReady, baseAmount: baseMinor } }
            : {}),
        },
        undefined,
        photoOwnerId,
      );
      // The payment is queued: its photos may upload now. It never waits for them.
      await releaseDrafts(getDb(), photoOwnerId);
      kickUploads(group.group_id);
      void navigate('/group');
    } catch {
      setFailed(true);
      setConfirming(false);
      setBusy(false);
    }
  }

  function markPaid() {
    setAttempted(true);
    if (!result.ok || samePair) {
      inputRef.current?.focus();
      return;
    }
    if (rateBlocked || baseMinor === null || baseMinor <= 0) {
      document.getElementById('settle-rate-own')?.focus();
      return;
    }
    if (over && !confirming) {
      setConfirming(true);
      return;
    }
    void save();
  }

  const nameOf = view.nameOf;
  if (memberIds.length < 2) {
    return (
      <section aria-labelledby="screen-title" className="settle">
        <h1 id="screen-title">{s.title}</h1>
        <p className="notice">{s.noOthers}</p>
        <Link className="button button--secondary" to="/group">
          {s.back}
        </Link>
      </section>
    );
  }

  return (
    <section aria-labelledby="screen-title" className="settle">
      <h1 id="screen-title">{s.title}</h1>
      <form
        className="card stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          markPaid();
        }}
      >
        <div>
          <h2 className="settle__pair">
            {samePair ? s.chooseTitle : s.pays(nameOf(payer), nameOf(receiver))}
          </h2>
          <p className="field__hint">
            {suggested ? s.suggested(formatAmount(suggested.amount, view.currency)) : s.noSuggested}
          </p>
        </div>

        {fixed ? null : (
          <div className="settle__choose">
            <MemberSelect
              id="settle-payer"
              label={s.payer}
              value={payer}
              view={view}
              onChange={(id) => {
                setPayer(id);
                setConfirming(false);
              }}
            />
            <MemberSelect
              id="settle-receiver"
              label={s.receiver}
              value={receiver}
              view={view}
              onChange={(id) => {
                setReceiver(id);
                setConfirming(false);
              }}
            />
          </div>
        )}
        {samePair && payer === receiver ? (
          <p role="alert" className="field__error">
            {s.sameMember}
          </p>
        ) : null}

        <AmountField
          id="settle-amount"
          label={s.amountLabel}
          value={text}
          currency={currency}
          onChange={(value) => {
            setTyped(value);
            setConfirming(false);
          }}
          error={error}
          hint={s.partialHint}
          inputRef={inputRef}
        />
        <div className="field">
          <CurrencyPicker
            id="settle-currency"
            label={t.currency.settle.currency}
            value={currency}
            onChange={(code) => {
              setCurrency(code);
              setTyped(null);
              setManual('');
              setManualOpen(false);
              setConfirming(false);
            }}
          />
          <p className="field__hint">{t.currency.settle.hint}</p>
        </div>
        <RateSection
          id="settle-rate"
          currency={currency}
          baseCurrency={view.currency}
          rate={rate}
          total={result.ok ? result.minor : null}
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
        {attempted && rateBlocked && result.ok ? (
          <p role="alert" className="field__error">
            {t.currency.settle.needsRate}
          </p>
        ) : null}
        <PhotoSection
          groupId={group.group_id}
          memberId={memberId}
          state={state}
          ownerType="settlement"
          ownerId={photoOwnerId}
          draft
        />
      </form>

      <section aria-labelledby="preview-title" className="card stack">
        <h2 id="preview-title">{s.previewTitle}</h2>
        <div aria-live="polite" aria-atomic="true" className="stack" data-testid="preview">
          {preview && result.ok ? (
            <>
              <ul className="preview-list">
                {[[payer, preview.fromAfter] as const, [receiver, preview.toAfter] as const].map(
                  ([id, after]) => (
                    <li key={id}>
                      {s.previewLine(nameOf(id), formatSigned(after, view.currency))}{' '}
                      <span className="field__hint">
                        {s.previewBefore(formatSigned(view.balances.get(id) ?? 0, view.currency))}
                      </span>
                    </li>
                  ),
                )}
              </ul>
              <p>{s.remaining(preview.remaining.length)}</p>
              {preview.remaining.length > 0 ? (
                <ul className="preview-list">
                  {preview.remaining.map((x) => (
                    <li key={`${x.from}:${x.to}`}>
                      {s.remainingLine(
                        nameOf(x.from),
                        nameOf(x.to),
                        formatAmount(x.amount, view.currency),
                      )}
                    </li>
                  ))}
                </ul>
              ) : null}
              {preview.overpayment.fromOverpays ? (
                <p className="warning">
                  <strong>{s.warning}:</strong>{' '}
                  {preview.fromOwes > 0
                    ? s.overFrom(nameOf(payer), formatAmount(preview.fromOwes, view.currency))
                    : s.overFromZero(nameOf(payer))}
                </p>
              ) : null}
              {preview.overpayment.toOverpaid ? (
                <p className="warning">
                  <strong>{s.warning}:</strong>{' '}
                  {preview.toOwed > 0
                    ? s.overTo(nameOf(receiver), formatAmount(preview.toOwed, view.currency))
                    : s.overToZero(nameOf(receiver))}
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      </section>

      <div className="settle__actions">
        {/* Payment buttons (PayPal, Monzo, ...) arrive in phase M4. They go above this button. */}
        <button type="button" className="button button--block" disabled={busy} onClick={markPaid}>
          {s.markPaid}
        </button>
      </div>

      {confirming && result.ok && baseMinor !== null ? (
        <div className="confirm" role="group" aria-labelledby="confirm-title">
          <p id="confirm-title" className="confirm__title">
            {s.confirmTitle}
          </p>
          <p>{s.confirmOver}</p>
          <p className="field__hint">
            {s.confirmQuestion(
              nameOf(payer),
              nameOf(receiver),
              foreign
                ? `${formatMoneyText(result.minor, currency)} (${formatAmount(baseMinor, view.currency)})`
                : formatAmount(result.minor, view.currency),
            )}
          </p>
          <div className="button-row">
            <button
              type="button"
              className="button button--secondary"
              onClick={() => setConfirming(false)}
            >
              {s.confirmNo}
            </button>
            <button type="button" className="button" disabled={busy} onClick={() => void save()}>
              {s.confirmYes}
            </button>
          </div>
        </div>
      ) : null}

      {failed ? (
        <p role="alert" className="field__error">
          {s.saveFailed}
        </p>
      ) : null}

      {others.length > 0 ? (
        <Link className="transfer-card transfer-card--quiet" to="/group">
          <span className="transfer-card__text">{s.otherTransfers(others.length)}</span>
        </Link>
      ) : null}
    </section>
  );
}

interface MemberSelectProps {
  id: string;
  label: string;
  value: string;
  view: BalanceView;
  onChange: (memberId: string) => void;
}

function MemberSelect({ id, label, value, view, onChange }: MemberSelectProps) {
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        {view.rows.map((row) => (
          <option key={row.memberId} value={row.memberId}>
            {row.name}
          </option>
        ))}
      </select>
    </div>
  );
}
