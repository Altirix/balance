import { useMemo, useRef, useState } from 'react';
import { newId } from '@balance/schema';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { GroupRow } from '../../db/schema';
import { useGroupState } from '../../features/expenses/state';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { CheckCircleIcon } from '../../components/icons';
import { PageHeader } from '../../components/PageHeader';
import { useForeignPayment } from '../../features/settlements/foreign';
import { recordSettlement, todayOf } from '../../features/settlements/actions';
import { formatAmount, formatSigned, parseAmountField } from '../../features/settlements/money';
import { buildBalanceView, type BalanceView } from '../../features/settlements/view';
import { releaseDrafts } from '../../features/attachments/local';
import { kickUploads } from '../../features/attachments/queue';
import { getDb } from '../../db/schema';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { AmountField } from './AmountField';
import { amountError } from './amount-error';
import {
  followedText,
  markPaidStep,
  overpays,
  paidAmountText,
  previewOf,
  type PaymentPreview,
} from './payment-form';
import { RateSection } from '../expenses/RateSection';
import { PhotoSection } from '../attachments/PhotoSection';
import '../../styles/balances.css';
import { navigateUp } from '../../features/navigation/up';

/** Settle up: pick or confirm who pays whom, set the amount (partial is fine), mark as paid. */
export function SettleUp() {
  const session = useGroupSession();
  if (session.status !== 'ready') {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={t.balances.settle.title} />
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
        <PageHeader title={t.balances.settle.title} />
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
  const pair = fixedPair(params, memberIds);
  const fixed = pair !== null;
  const [start] = useState(() => pair ?? firstPair(memberIds, view.transfers[0], memberId));
  const [payer, setPayer] = useState(start.from);
  const [receiver, setReceiver] = useState(start.to);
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
  const text = followedText(typed, suggested, currency, view);
  const result = parseAmountField(text, currency);
  const minor = result.ok ? result.minor : null;
  const samePair = payer === receiver || payer === '' || receiver === '';
  const error = typed !== null || attempted ? amountError(result, currency) : null;

  const today = todayOf(state);
  const { rate, rateReady, foreign, baseMinor, rateBlocked } = useForeignPayment({
    minor,
    currency,
    baseCurrency: view.currency,
    date: today,
    manual,
  });

  const preview = samePair ? null : previewOf(view, payer, receiver, baseMinor);
  const over = overpays(preview);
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
      navigateUp(navigate, '/group');
    } catch {
      setFailed(true);
      setConfirming(false);
      setBusy(false);
    }
  }

  function markPaid() {
    setAttempted(true);
    const step = samePair
      ? 'amount'
      : markPaidStep({ amountOk: result.ok, rateBlocked, baseMinor, over, confirming });
    if (step === 'amount') inputRef.current?.focus();
    else if (step === 'rate') document.getElementById('settle-rate-own')?.focus();
    else if (step === 'confirm') setConfirming(true);
    else void save();
  }

  const nameOf = view.nameOf;
  if (memberIds.length < 2) return <NoForm settled={false} />;

  // Nothing left to pay and no pair chosen from a transfer: there is no form to fill in.
  if (view.transfers.length === 0 && !fixed) return <NoForm settled />;

  return (
    <section aria-labelledby="screen-title" className="settle">
      <PageHeader title={s.title} backTo="/group" backLabel={s.back} />
      <form
        className="settle__form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          markPaid();
        }}
      >
        <div className="card stack">
          <PairChoice
            view={view}
            payer={payer}
            receiver={receiver}
            fixed={fixed}
            suggested={suggested}
            onPayer={(id) => {
              setPayer(id);
              setConfirming(false);
            }}
            onReceiver={(id) => {
              setReceiver(id);
              setConfirming(false);
            }}
          />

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
            total={minor}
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
          <details className="settle__photos">
            <summary>{s.photosToggle}</summary>
            <PhotoSection
              groupId={group.group_id}
              memberId={memberId}
              state={state}
              ownerType="settlement"
              ownerId={photoOwnerId}
              draft
            />
          </details>
        </div>

        <section aria-labelledby="preview-title" className="card stack">
          <h2 id="preview-title">{s.previewTitle}</h2>
          <div aria-live="polite" aria-atomic="true" className="stack" data-testid="preview">
            {preview && result.ok ? (
              <SettlePreview view={view} preview={preview} payer={payer} receiver={receiver} />
            ) : null}
          </div>
        </section>

        {confirming && result.ok && baseMinor !== null ? (
          <ConfirmOver
            question={s.confirmQuestion(
              nameOf(payer),
              nameOf(receiver),
              paidAmountText(result.minor, currency, baseMinor, view),
            )}
            busy={busy}
            onNo={() => setConfirming(false)}
            onYes={() => void save()}
          />
        ) : null}

        {failed ? (
          <p role="alert" className="field__error">
            {s.saveFailed}
          </p>
        ) : null}

        {/* Payment links (PayPal, Monzo, ...) live on the Pay screen. This button records the payment. */}
        <div className="form-actions">
          <p className="form-actions__summary">{t.sheets.settle.summary}</p>
          <button type="submit" className="button button--block" disabled={busy}>
            {s.markPaid}
          </button>
        </div>
      </form>

      {others.length > 0 ? (
        <Link className="transfer-card transfer-card--quiet" to="/group">
          <span className="transfer-card__text">{s.otherTransfers(others.length)}</span>
        </Link>
      ) : null}
    </section>
  );
}

interface PairChoiceProps {
  view: BalanceView;
  payer: string;
  receiver: string;
  fixed: boolean;
  suggested: BalanceView['transfers'][number] | undefined;
  onPayer: (memberId: string) => void;
  onReceiver: (memberId: string) => void;
}

/** The pair heading, the suggested amount, and the two member pickers when the pair is not fixed. */
function PairChoice({
  view,
  payer,
  receiver,
  fixed,
  suggested,
  onPayer,
  onReceiver,
}: PairChoiceProps) {
  const s = t.balances.settle;
  const samePair = payer === receiver || payer === '' || receiver === '';
  return (
    <>
      <div>
        <h2 className="settle__pair">
          {samePair ? s.chooseTitle : s.pays(view.nameOf(payer), view.nameOf(receiver))}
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
            onChange={onPayer}
          />
          <MemberSelect
            id="settle-receiver"
            label={s.receiver}
            value={receiver}
            view={view}
            onChange={onReceiver}
          />
        </div>
      )}
      {samePair && payer === receiver ? (
        <p role="alert" className="field__error">
          {s.sameMember}
        </p>
      ) : null}
    </>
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

/** The pair of the transfer card in the query, or null when there is none or it is not valid. */
function fixedPair(
  params: URLSearchParams,
  memberIds: readonly string[],
): { from: string; to: string } | null {
  const from = params.get('from');
  const to = params.get('to');
  if (from === null || to === null || from === to) return null;
  return memberIds.includes(from) && memberIds.includes(to) ? { from, to } : null;
}

/** With no pair in the query: my first suggested transfer, else me and the next member. */
function firstPair(
  memberIds: readonly string[],
  first: BalanceView['transfers'][number] | undefined,
  memberId: string,
): { from: string; to: string } {
  if (first !== undefined) return { from: first.from, to: first.to };
  return {
    from: memberIds.includes(memberId) ? memberId : '',
    to: memberIds.find((id) => id !== memberId) ?? '',
  };
}

/** A screen with no form: fewer than two members, or nothing left to pay. */
function NoForm({ settled }: { settled: boolean }) {
  const s = t.balances.settle;
  return (
    <section aria-labelledby="screen-title" className="settle">
      <PageHeader title={s.title} backTo="/group" backLabel={s.back} />
      {settled ? (
        <>
          <div className="settled-state" role="status">
            <CheckCircleIcon className="settled-state__icon" />
            <div>
              <p className="settled-state__title">{s.settledTitle}</p>
              <p className="field__hint">{s.settledBody}</p>
            </div>
          </div>
          <div className="settle__empty">
            <Link className="button" to="/group?payments=all">
              {s.viewPayments}
            </Link>
          </div>
        </>
      ) : (
        <>
          <p className="notice">{s.noOthers}</p>
          <Link className="button button--secondary" to="/group">
            {s.back}
          </Link>
        </>
      )}
    </section>
  );
}

interface PreviewProps {
  view: BalanceView;
  preview: PaymentPreview;
  payer: string;
  receiver: string;
}

/** The balances of the two members after the payment, what is left, and any overpayment. */
function SettlePreview({ view, preview, payer, receiver }: PreviewProps) {
  const s = t.balances.settle;
  const { nameOf } = view;
  return (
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
              {s.remainingLine(nameOf(x.from), nameOf(x.to), formatAmount(x.amount, view.currency))}
            </li>
          ))}
        </ul>
      ) : null}
      {preview.overpayment.fromOverpays ? (
        <OverWarning
          text={
            preview.fromOwes > 0
              ? s.overFrom(nameOf(payer), formatAmount(preview.fromOwes, view.currency))
              : s.overFromZero(nameOf(payer))
          }
        />
      ) : null}
      {preview.overpayment.toOverpaid ? (
        <OverWarning
          text={
            preview.toOwed > 0
              ? s.overTo(nameOf(receiver), formatAmount(preview.toOwed, view.currency))
              : s.overToZero(nameOf(receiver))
          }
        />
      ) : null}
    </>
  );
}

function OverWarning({ text }: { text: string }) {
  return (
    <p className="warning">
      <strong>{t.balances.settle.warning}:</strong> {text}
    </p>
  );
}

/** "Pay more than is owed?": asked once before an overpayment is saved. */
function ConfirmOver({
  question,
  busy,
  onNo,
  onYes,
}: {
  question: string;
  busy: boolean;
  onNo: () => void;
  onYes: () => void;
}) {
  const s = t.balances.settle;
  return (
    <div className="confirm" role="group" aria-labelledby="confirm-title">
      <p id="confirm-title" className="confirm__title">
        {s.confirmTitle}
      </p>
      <p>{s.confirmOver}</p>
      <p className="field__hint">{question}</p>
      <div className="button-row">
        <button type="button" className="button button--secondary" onClick={onNo}>
          {s.confirmNo}
        </button>
        <button type="button" className="button" disabled={busy} onClick={onYes}>
          {s.confirmYes}
        </button>
      </div>
    </div>
  );
}
