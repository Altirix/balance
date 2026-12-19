import { useId, useState, type ReactNode } from 'react';
import type { Transfer } from '@balance/core';
import { newId } from '@balance/schema';
import { Link, useNavigate, useSearchParams } from '../../app/router';
import { BottomSheet } from '../../components/BottomSheet';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { CheckIcon, CloseIcon } from '../../components/icons';
import { MemberAvatar } from '../../components/MemberAvatar';
import { PageHeader } from '../../components/PageHeader';
import { useModal } from '../../components/useModal';
import { removePhoto } from '../../features/attachments/photos';
import {
  amountToInputText,
  currencySymbol,
  formatAmount,
  formatSigned,
} from '../../features/currency/format';
import { navigateUp } from '../../features/navigation/up';
import { useGroupView, type GroupView } from '../../features/settlements/group-view';
import type { BalanceView, Over, PaymentPreview } from '../../features/settlements/model';
import { releasePaymentPhotos, usePaymentPhotos } from '../../features/settlements/photos';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { PhotoSection } from '../attachments/PhotoSection';
import { photoItems, usePhotoFile, type Item } from '../attachments/usePhotoFile';
import { MoneyField } from '../../components/form/fields';
import { RateSection } from '../../components/form/RateSection';
import { ALL_PAYMENTS } from './shared';
import { usePaymentForm, type PaymentForm } from '../../components/form/payment-form';
import { SettlePick, startPick, type Pair, type PickState } from './SettlePick';
import { FieldError, Notice } from '../../components/Notice';
import '../../styles/balances.css';
import '../../styles/settle-up.css';
import '../../styles/delete-sheet.css';

/** Settle up: who pays whom (partial is fine), the amount, then Mark as paid. */
export function SettleUp() {
  const g = useGroupView();
  if (g === null) {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={t.common.settleUp} />
      </section>
    );
  }
  const ids = g.view.rows.map((r) => r.memberId);
  if (ids.length < 2) {
    return (
      <section aria-labelledby="screen-title" className="settle">
        <PageHeader title={t.common.settleUp} backTo="/group" backLabel={t.common.backToBalances} />
        <Notice>{t.balances.settle.noOthers}</Notice>
        <Link className="button button--secondary" to="/group">
          {t.common.backToBalances}
        </Link>
      </section>
    );
  }
  return <SettleForm g={g} ids={ids} />;
}

/** The pair of a transfer card in the query, when both are members and differ. */
function pairOf(params: URLSearchParams, ids: readonly string[]): Pair | null {
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  return from !== to && ids.includes(from) && ids.includes(to) ? { from, to } : null;
}

function SettleForm({ g, ids }: { g: GroupView; ids: string[] }) {
  const s = t.balances.settle;
  const { view } = g;
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const fixed = pairOf(params, ids);
  // From the transfer card in the query, else the first suggested transfer, else me and another.
  const [pair, setPair] = useState<Pair>(
    () => fixed ?? view.transfers[0] ?? startPick(view, ids, g.who.memberId, null).other,
  );
  // "Choose a payment" over the form, while open: what it has picked so far.
  const [picking, setPicking] = useState<PickState | null>(null);
  // A new payment has its ID from the start, so photos picked in the form can name their owner.
  const [paymentId] = useState(newId);
  const suggested = view.transfers.find((x) => x.from === pair.from && x.to === pair.to);
  const form = usePaymentForm({
    g,
    from: pair.from,
    to: pair.to,
    id: 'settle',
    paymentId,
    followed: (currency) =>
      suggested && currency === view.currency ? amountToInputText(suggested.amount, currency) : '',
    async onSaved() {
      await releasePaymentPhotos(g.who.groupId, paymentId);
      navigateUp(navigate, '/group');
    },
  });

  // Nothing left to pay and no pair from a transfer card: no form to fill in.
  if (view.transfers.length === 0 && fixed === null) {
    return (
      <section aria-labelledby="screen-title" className="settle settle--screen">
        <PageHeader title={t.common.settleUp} backTo="/group" backLabel={t.common.backToBalances} />
        <SettledState g={g} />
      </section>
    );
  }
  const index = view.transfers.findIndex((x) => x.from === pair.from && x.to === pair.to);
  const position = index < 0 ? t.common.change : s.position(index + 1, view.transfers.length);
  return (
    <>
      <section
        aria-labelledby="screen-title"
        className="settle settle--screen"
        hidden={picking !== null}
      >
        {picking !== null ? null : (
          <PageHeader
            title={t.common.settleUp}
            backTo="/group"
            backLabel={t.common.backToBalances}
            action={
              <button
                type="button"
                className="settle__position"
                aria-label={s.positionLabel(position)}
                onClick={() => setPicking(startPick(view, ids, g.who.memberId, pair))}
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
            form.markPaid(e.currentTarget);
          }}
        >
          <PairHead g={g} pair={pair} />
          <AmountBlock form={form} view={view} suggested={suggested} />
          <RateSection {...form.rateProps} />
          <FieldError>{form.rateError}</FieldError>
          <Preview form={form} view={view} pair={pair} />
          <PickedPhotos g={g} ownerId={paymentId} />
          {form.overConfirm === null ? null : (
            <OverSheet {...form.overConfirm} view={view} pair={pair} form={form} />
          )}
          <SettleFoot form={form} />
        </form>
      </section>
      {/* Kept mounted while Settle up shows, so photos picked there stay with the payment. */}
      <SettlePick
        picking={picking}
        view={view}
        meId={g.who.memberId}
        ids={ids}
        pair={pair}
        onPick={setPicking}
        withPayment={
          <WithPayment form={form}>
            <PhotoSection
              groupId={g.who.groupId}
              memberId={g.who.memberId}
              state={g.state}
              ownerType="settlement"
              ownerId={paymentId}
              draft
            />
          </WithPayment>
        }
        onBack={() => setPicking(null)}
        onUse={(next) => {
          setPair(next);
          form.setText(null);
          setPicking(null);
        }}
      />
    </>
  );
}

/** "After this payment", or what it waits for (board SettleUpNoAmount). */
function Preview({ form, view, pair }: { form: PaymentForm; view: BalanceView; pair: Pair }) {
  const s = t.balances.settle;
  const { preview, amount } = form;
  return (
    <section aria-labelledby="preview-title" className="settle-after">
      <div aria-live="polite" aria-atomic="true" data-testid="preview">
        <h2 id="preview-title" className="settle-after__title">
          {s.previewTitle}
        </h2>
        {preview !== null && amount.minor !== null ? (
          <After view={view} preview={preview} pair={pair} />
        ) : amount.minor === null || form.rateBlocked ? (
          <p className="empty-line">
            {amount.minor === null ? s.previewNeedsAmount : s.previewNeedsRate}
          </p>
        ) : null}
      </div>
    </section>
  );
}

/** Why the save failed (board SettleUpFailed), when it did, and the button. */
function SettleFoot({ form }: { form: PaymentForm }) {
  const s = t.balances.settle;
  return (
    <div className="form-actions">
      {form.failed ? (
        <p role="alert" className="form-actions__problem">
          {s.saveFailed}
        </p>
      ) : null}
      <button
        type="submit"
        className="button button--block"
        disabled={form.busy || form.amount.minor === null}
      >
        <CheckIcon className="icon" />
        {form.failed ? t.common.tryAgain : t.common.markAsPaid}
      </button>
    </div>
  );
}

/** Both avatars with a dashed arrow, and "Marta pays Ines" (board SettleUp). */
function PairHead({ g, pair }: { g: GroupView; pair: Pair }) {
  const s = t.balances.settle;
  const { tones } = g;
  const name = g.view.nameOf;
  return (
    <div className="settle__pair-head">
      <div className="settle__avatars" aria-hidden="true">
        <MemberAvatar name={name(pair.from)} index={tones.get(pair.from) ?? 0} />
        <span className="settle__arrow" />
        <MemberAvatar name={name(pair.to)} index={tones.get(pair.to) ?? 0} />
      </div>
      <h2 className="settle__pays">
        {name(pair.from)} <span className="settle__pays-word">{s.paysWord}</span> {name(pair.to)}
      </h2>
    </div>
  );
}

/**
 * The amount, big, and the line under it: "Change it for a part payment.", for less than the
 * suggested transfer "Part payment of €188.01 · pay it all" (board SettleUpPartial), or for more
 * than owed the amber line (board SettleUpOver); then the currency pill.
 */
function AmountBlock(props: {
  form: PaymentForm;
  view: BalanceView;
  suggested: Transfer | undefined;
}) {
  const s = t.balances.settle;
  const { form, view, suggested } = props;
  const { minor } = form.amount;
  const over = form.preview?.over;
  const partial =
    suggested && form.currency === view.currency && minor !== null && minor < suggested.amount;
  return (
    <div
      className={
        form.amount.problem === 'not-positive' ? 'amount-hero amount-hero--zero' : 'amount-hero'
      }
    >
      <MoneyField
        id="settle-amount"
        hero
        label={s.amountLabel}
        unit=""
        prefix={currencySymbol(form.currency)}
        placeholder="0.00"
        value={form.text}
        onChange={form.setText}
        error={form.error}
      />
      {form.error !== null ? null : over ? (
        <OverLine over={over} view={view} />
      ) : partial ? (
        <p className="settle__amount-hint">
          {s.partOf} <strong>{formatAmount(suggested.amount, view.currency)}</strong> ·{' '}
          <button
            type="button"
            className="settle__pay-all"
            onClick={() => form.setText(amountToInputText(suggested.amount, view.currency))}
          >
            {s.payAll}
          </button>
        </p>
      ) : (
        <p className="settle__amount-hint">{s.changeHint}</p>
      )}
      <CurrencyPicker id="settle-currency" pill value={form.currency} onChange={form.setCurrency} />
    </div>
  );
}

/** "Ines is owed €188.01. This is €11.99 more." */
function OverLine({ over, view }: { over: Over; view: BalanceView }) {
  const s = t.balances.settle;
  const money = (n: number) => formatAmount(n, view.currency);
  const owed = over.owed > 0 ? money(over.owed) : null;
  const text = s.overPill(view.nameOf(over.id), over.who === 'to', owed, money(over.more));
  return (
    <p className="settle__over" role="status">
      {text}
    </p>
  );
}

/**
 * "After this payment" (boards SettleUp, SettleUpPartial): the payer and the receiver with their
 * balance before, struck through, and after; then the transfers left, the rest of this one first
 * in the accent colour.
 */
function After({
  view,
  preview,
  pair,
}: {
  view: BalanceView;
  preview: PaymentPreview;
  pair: Pair;
}) {
  const s = t.balances.settle;
  const money = (n: number) => formatSigned(n, view.currency);
  const rest = (x: Transfer) => x.from === pair.from && x.to === pair.to;
  return (
    <>
      <ul className="settle-after__people">
        {(
          [
            [pair.from, preview.fromAfter],
            [pair.to, preview.toAfter],
          ] as const
        ).map(([id, after]) => (
          <li key={id} className="settle-after__person">
            <span className="settle-after__name">{view.nameOf(id)}</span>
            <del
              className="settle-after__before"
              aria-label={s.before(money(view.balances.get(id) ?? 0))}
            >
              {money(view.balances.get(id) ?? 0)}
            </del>
            <span className="settle-after__after" data-sign={Math.sign(after)}>
              {money(after)}
            </span>
          </li>
        ))}
      </ul>
      <p className="settle-after__left">{s.transfersLeft(preview.remaining.length)}</p>
      {preview.remaining.length > 0 ? (
        <ul className="settle-after__transfers">
          {preview.remaining.map((x) => (
            <li
              key={`${x.from}:${x.to}`}
              className={
                rest(x)
                  ? 'settle-after__transfer settle-after__transfer--rest'
                  : 'settle-after__transfer'
              }
            >
              <span>
                {s.arrow(view.nameOf(x.from), view.nameOf(x.to))}
                {rest(x) ? ` · ${s.restOfThis}` : ''}
              </span>
              <span>{formatAmount(x.amount, view.currency)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

/** "Pay more than owed?", asked once before an overpayment is saved (board SettleUpOverConfirm). */
function OverSheet(props: {
  over: Over;
  view: BalanceView;
  pair: Pair;
  amount: string;
  form: PaymentForm;
}) {
  const s = t.balances.settle;
  const { over, view, form } = props;
  const uid = useId();
  const { rootRef, keepRef, onKeyDown } = useModal(form.cancelConfirm, form.busy);
  const money = (n: number) => formatAmount(n, view.currency);
  const name = view.nameOf(over.id);
  return (
    <BottomSheet
      look="cat"
      modal={{ rootRef, onKeyDown }}
      role="alertdialog"
      titleId={`${uid}-title`}
      title={s.overSheetTitle}
      describedBy={`${uid}-body`}
      closeLabel={s.overSheetClose}
      closeRef={keepRef}
      className="delete-sheet"
      busy={form.busy}
      onClose={form.cancelConfirm}
    >
      <div className="delete-sheet__card">
        <span className="delete-sheet__text settle__sheet-pair">
          {s.arrow(view.nameOf(props.pair.from), view.nameOf(props.pair.to))}
        </span>
        <span className="delete-sheet__amount">{props.amount}</span>
      </div>
      <p id={`${uid}-body`} className="delete-sheet__body">
        {(over.who === 'to' ? s.overSheetTo : s.overSheetFrom)(
          name,
          money(over.owed),
          money(over.after),
        )}
      </p>
      <button
        type="button"
        className="button button--block delete-sheet__yes"
        disabled={form.busy}
        onClick={form.save}
      >
        <CheckIcon className="icon" />
        {s.overSheetYes(props.amount)}
      </button>
    </BottomSheet>
  );
}

/** Everyone is settled (board SettleUpSettled): the check, the last payment, View payments. */
function SettledState({ g }: { g: GroupView }) {
  const s = t.balances.settle;
  const last = g.view.payments[0];
  return (
    <>
      <div className="settled-hero" role="status">
        <span className="settled-hero__icon" aria-hidden="true">
          <CheckIcon className="icon" />
        </span>
        <p className="settled-hero__title">{s.settledTitle}</p>
        <p className="settled-hero__body">{s.settledBody}</p>
      </div>
      {last === undefined ? null : (
        <section className="settled-last" aria-labelledby="settled-last-title">
          <h2 id="settled-last-title" className="settled-last__title">
            {s.lastPayment}
          </h2>
          <p className="settled-last__row">
            <span>
              {s.lastPaymentLine(
                last.fromName,
                last.toName,
                formatShortDate(last.record.data.settled_date, g.today),
              )}
            </span>
            <span className="settled-last__amount">
              {formatAmount(last.record.data.base_amount, g.view.currency)}
            </span>
          </p>
        </section>
      )}
      <div className="form-actions">
        <Link className="button button--secondary button--block" {...ALL_PAYMENTS}>
          {s.viewPayments}
        </Link>
      </div>
    </>
  );
}

/**
 * The photos picked for this payment (board SettleUpPhoto): thumbnail, "Photo added" and ×. They
 * are drafts until Mark as paid, so × drops one at once.
 */
function PickedPhotos({ g, ownerId }: { g: GroupView; ownerId: string }) {
  const rows = usePaymentPhotos(ownerId);
  const items = photoItems(rows, g.state.attachments, ownerId, g.who.groupId);
  if (items.length === 0) return null;
  return (
    <ul className="settle-photos" aria-label={t.attachments.section.title}>
      {items.map((item, i) => (
        <PhotoRow
          key={item.photo.id}
          item={item}
          number={i + 1}
          onRemove={() => {
            removePhoto(g.who, item.photo.id, null).catch(() => undefined);
          }}
        />
      ))}
    </ul>
  );
}

function PhotoRow({
  item,
  number,
  onRemove,
}: {
  item: Item;
  number: number;
  onRemove: () => void;
}) {
  // A draft is on this device, so its file is always here.
  const { file } = usePhotoFile(item.photo, false);
  return (
    <li className="settle-photos__row">
      <span className="settle-photos__thumb">
        {file.status === 'ready' ? (
          <img
            src={file.url}
            width={item.photo.data.width}
            height={item.photo.data.height}
            alt=""
          />
        ) : null}
      </span>
      <span className="settle-photos__text">{t.attachments.added}</span>
      <button
        type="button"
        className="settle-photos__remove"
        aria-label={t.attachments.removeN(number)}
        onClick={onRemove}
      >
        <CloseIcon className="icon" />
      </button>
    </li>
  );
}

/** "With the payment": the currency it was paid in, then the photos (board SettleUpPick). */
function WithPayment({ form, children }: { form: PaymentForm; children: ReactNode }) {
  const s = t.balances.settle;
  return (
    <>
      <h2 className="settle-pick__head">{s.pickWith}</h2>
      <div className="settle-pick__card">
        <div className="settle-pick__row">
          <span className="settle-pick__text">
            <span id="settle-pick-currency">{s.otherCurrency}</span>
            <span className="settle-pick__sub">{s.otherCurrencyHint}</span>
          </span>
          <CurrencyPicker
            id="settle-pick-currency-button"
            pill
            value={form.currency}
            onChange={form.setCurrency}
          />
        </div>
      </div>
      {children}
    </>
  );
}
