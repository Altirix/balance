import { useMemo, useState, type ReactNode } from 'react';
import { newId } from '@balance/schema';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { GroupRow } from '../../db/schema';
import { useGroupState } from '../../features/expenses/state';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { CheckIcon } from '../../components/icons';
import { MemberAvatar } from '../../components/MemberAvatar';
import { PageHeader } from '../../components/PageHeader';
import { currencySymbol } from '../../features/currency/format';
import { useForeignPayment } from '../../features/settlements/foreign';
import { recordSettlement, todayOf } from '../../features/settlements/actions';
import { amountFieldText, formatAmount, parseAmountField } from '../../features/settlements/money';
import { buildBalanceView, type BalanceView } from '../../features/settlements/view';
import { releaseDrafts } from '../../features/attachments/local';
import { kickUploads } from '../../features/attachments/queue';
import { getDb } from '../../db/schema';
import { memberTones } from '../../group/local';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { amountError } from './amount-error';
import { followedText, markPaidStep, overpays, paidAmountText, previewOf } from './payment-form';
import { MoneyField } from '../expenses/fields';
import { RateSection } from '../expenses/RateSection';
import { PhotoSection } from '../attachments/PhotoSection';
import { SettlePhotos } from './SettlePhotos';
import { SettleAfter } from './SettleAfter';
import { OverPill, OverSheet, overOf, SettledState } from './SettleParts';
import { SettlePick } from './SettlePick';
import '../../styles/balances.css';
import '../../styles/settle-up.css';
import { navigateUp } from '../../features/navigation/up';

/** Settle up: pick or confirm who pays whom, set the amount (partial is fine), mark as paid. */
export function SettleUp() {
  const session = useGroupSession();
  if (session.status !== 'ready') {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={t.common.settleUp} />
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
        <PageHeader title={t.common.settleUp} />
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
  const [picking, setPicking] = useState(false);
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
  const tones = useMemo(() => memberTones(state), [state]);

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
  const overBy =
    preview !== null && baseMinor !== null ? overOf(preview, baseMinor, payer, receiver) : null;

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
    if (step === 'amount') document.getElementById(AMOUNT_ID)?.focus();
    else if (step === 'rate') document.getElementById('settle-rate-own')?.focus();
    else if (step === 'confirm') setConfirming(true);
    else void save();
  }

  const changeCurrency = (code: string) => {
    setCurrency(code);
    setTyped(null);
    setManual('');
    setManualOpen(false);
    setConfirming(false);
  };

  if (memberIds.length < 2) return <NoForm />;

  // Nothing left to pay and no pair chosen from a transfer: there is no form to fill in.
  if (view.transfers.length === 0 && !fixed) {
    return (
      <section aria-labelledby="screen-title" className="settle settle--screen">
        <PageHeader title={t.common.settleUp} backTo="/group" backLabel={t.common.backToBalances} />
        <SettledState state={state} view={view} today={today} />
      </section>
    );
  }

  const index = view.transfers.findIndex((x) => x.from === payer && x.to === receiver);
  const position = index < 0 ? t.common.change : s.position(index + 1, view.transfers.length);
  const shown = preview !== null && result.ok ? preview : null;

  return (
    <>
      <section aria-labelledby="screen-title" className="settle settle--screen" hidden={picking}>
        {picking ? null : (
          <PageHeader
            title={t.common.settleUp}
            backTo="/group"
            backLabel={t.common.backToBalances}
            action={
              <button
                type="button"
                className="settle__position"
                aria-label={s.positionLabel(position)}
                onClick={() => setPicking(true)}
              >
                {position}
              </button>
            }
          />
        )}
        <form
          className="settle__form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            markPaid();
          }}
        >
          <PairHead view={view} tones={tones} payer={payer} receiver={receiver} />
          <AmountBlock
            text={text}
            currency={currency}
            view={view}
            suggested={suggested}
            minor={minor}
            zero={!result.ok && result.reason === 'not-positive'}
            error={error}
            over={overBy === null ? null : <OverPill over={overBy} view={view} />}
            onText={(value) => {
              setTyped(value);
              setConfirming(false);
            }}
            onCurrency={changeCurrency}
          />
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

          <section aria-labelledby="preview-title" className="settle-after">
            <div aria-live="polite" aria-atomic="true" data-testid="preview">
              {shown === null ? (
                <PreviewEmpty amountOk={result.ok} rateBlocked={rateBlocked} />
              ) : (
                <SettleAfter view={view} preview={shown} payer={payer} receiver={receiver} />
              )}
            </div>
          </section>
          <SettlePhotos
            groupId={group.group_id}
            memberId={memberId}
            state={state}
            ownerId={photoOwnerId}
          />
          {confirming && result.ok && baseMinor !== null && overBy !== null ? (
            <OverSheet
              over={overBy}
              view={view}
              payer={payer}
              receiver={receiver}
              amount={paidAmountText(result.minor, currency, baseMinor, view)}
              busy={busy}
              onClose={() => setConfirming(false)}
              onYes={() => void save()}
            />
          ) : null}

          <SettleActions failed={failed} disabled={busy || !result.ok} />
        </form>
      </section>
      {/* Kept mounted while Settle up shows, so photos picked there stay with the payment. */}
      <SettlePick
        open={picking}
        view={view}
        memberId={memberId}
        pair={{ from: payer, to: receiver }}
        currency={currency}
        onCurrency={changeCurrency}
        photos={
          <PhotoSection
            groupId={group.group_id}
            memberId={memberId}
            state={state}
            ownerType="settlement"
            ownerId={photoOwnerId}
            draft
          />
        }
        onBack={() => setPicking(false)}
        onUse={(next) => {
          setPayer(next.from);
          setReceiver(next.to);
          setTyped(null);
          setConfirming(false);
          setPicking(false);
        }}
      />
    </>
  );
}

/** The id of the amount field, focused when Mark as paid finds a problem there. */
const AMOUNT_ID = 'settle-amount';

/** Both avatars with a dashed arrow, and "Marta pays Ines" (board SettleUp). */
function PairHead(props: {
  view: BalanceView;
  tones: ReadonlyMap<string, number>;
  payer: string;
  receiver: string;
}) {
  const s = t.balances.settle;
  const { view, payer, receiver } = props;
  if (payer === receiver || payer === '' || receiver === '') {
    return <h2 className="settle__pays">{s.chooseTitle}</h2>;
  }
  return (
    <div className="settle__pair-head">
      <div className="settle__avatars" aria-hidden="true">
        <MemberAvatar name={view.nameOf(payer)} index={props.tones.get(payer) ?? 0} />
        <span className="settle__arrow" />
        <MemberAvatar name={view.nameOf(receiver)} index={props.tones.get(receiver) ?? 0} />
      </div>
      <h2 className="settle__pays">
        {view.nameOf(payer)} <span className="settle__pays-word">{s.paysWord}</span>{' '}
        {view.nameOf(receiver)}
      </h2>
    </div>
  );
}

/**
 * The amount to pay, big, with the line under it: "Change it for a part payment.", or for less
 * than the suggested transfer "Part payment of €188.01 · pay it all" (board SettleUpPartial); then
 * the currency pill.
 */
function AmountBlock(props: {
  text: string;
  currency: string;
  view: BalanceView;
  suggested: BalanceView['transfers'][number] | undefined;
  minor: number | null;
  /** Zero or less typed: the number greys like the empty field (board SettleUpNoAmount). */
  zero: boolean;
  error: string | null;
  /** More than owed: the amber line in place of the hint (board SettleUpOver). */
  over: ReactNode;
  onText: (text: string) => void;
  onCurrency: (code: string) => void;
}) {
  const s = t.balances.settle;
  const { suggested, view } = props;
  const partial =
    suggested !== undefined &&
    props.currency === view.currency &&
    props.minor !== null &&
    props.minor < suggested.amount;
  return (
    <div className={props.zero ? 'amount-hero amount-hero--zero' : 'amount-hero'}>
      <MoneyField
        id={AMOUNT_ID}
        hero
        label={s.amountLabel}
        unit=""
        prefix={currencySymbol(props.currency)}
        placeholder="0.00"
        value={props.text}
        onChange={props.onText}
        error={props.error}
      />
      {props.error !== null ? null : props.over !== null ? (
        props.over
      ) : partial ? (
        <p className="settle__amount-hint">
          {s.partOf} <strong>{formatAmount(suggested.amount, view.currency)}</strong> ·{' '}
          <button
            type="button"
            className="settle__pay-all"
            onClick={() => props.onText(amountFieldText(suggested.amount, view.currency))}
          >
            {s.payAll}
          </button>
        </p>
      ) : (
        <p className="settle__amount-hint">{s.changeHint}</p>
      )}
      <CurrencyPicker
        id="settle-currency"
        pill
        value={props.currency}
        onChange={props.onCurrency}
      />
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

/** A screen with no form: fewer than two members. */
function NoForm() {
  const s = t.balances.settle;
  return (
    <section aria-labelledby="screen-title" className="settle">
      <PageHeader title={t.common.settleUp} backTo="/group" backLabel={t.common.backToBalances} />
      <p className="notice">{s.noOthers}</p>
      <Link className="button button--secondary" to="/group">
        {t.common.backToBalances}
      </Link>
    </section>
  );
}

/**
 * "After this payment" before there is an amount, or a rate for a foreign amount, to show it for
 * (board SettleUpNoAmount).
 */
function PreviewEmpty({ amountOk, rateBlocked }: { amountOk: boolean; rateBlocked: boolean }) {
  const s = t.balances.settle;
  const needs = !amountOk ? 'amount' : rateBlocked ? 'rate' : null;
  return (
    <>
      <h2 id="preview-title" className="settle-after__title">
        {s.previewTitle}
      </h2>
      {needs === null ? null : (
        <p className="settle-after__empty">
          {needs === 'amount' ? s.previewNeedsAmount : s.previewNeedsRate}
        </p>
      )}
    </>
  );
}

/**
 * The foot: what the button records, or why the save failed (board SettleUpFailed), and Mark as
 * paid, then Try again. Payment links (PayPal, Monzo, ...) live on the Pay screen.
 */
function SettleActions({ failed, disabled }: { failed: boolean; disabled: boolean }) {
  const s = t.balances.settle;
  return (
    <div className="form-actions">
      {failed ? (
        <p role="alert" className="form-actions__problem">
          {s.saveFailed}
        </p>
      ) : (
        <p className="form-actions__summary">{t.sheets.settle.summary}</p>
      )}
      <button type="submit" className="button button--block" disabled={disabled}>
        <CheckIcon className="icon" />
        {failed ? t.common.tryAgain : t.common.markAsPaid}
      </button>
    </div>
  );
}
