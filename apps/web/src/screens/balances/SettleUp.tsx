import { useId, useState, type ReactNode } from 'react';
import type { Transfer } from '@balance/core';
import { newId } from '@balance/schema';
import { Link, useNavigate, useSearchParams } from '../../app/router';
import { BottomSheet } from '../../components/BottomSheet';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { Dropdown } from '../../components/Dropdown';
import { MoneyField } from '../../components/form/fields';
import { usePaymentForm, type PaymentForm } from '../../features/settlements/payment-form';
import { RateSection } from '../../components/form/RateSection';
import { CheckIcon, CloseIcon } from '../../components/icons';
import { MemberAvatar } from '../../components/MemberAvatar';
import { FieldError, Notice } from '../../components/Notice';
import { PageHeader } from '../../components/PageHeader';
import { useModal } from '../../components/useModal';
import { removePhoto } from '../../features/attachments/photos';
import {
  amountToInputText,
  currencySymbol,
  formatAmount,
  formatSigned,
} from '../../components/money';
import { navigateUp } from '../../app/up';
import {
  releasePaymentPhotos,
  useGroupView,
  usePaymentPhotos,
  type GroupView,
} from '../../features/settlements/group-view';
import type { BalanceView, PaymentPreview } from '../../features/settlements/model';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { PhotoSection } from '../attachments/PhotoSection';
import { photoItems, usePhotoFile, type Item } from '../attachments/usePhotoFile';
import { ALL_PAYMENTS } from './shared';
import '../../styles/balances.css';
import '../../styles/settle-up.css';
import '../../styles/delete-sheet.css';
import { FieldBlock } from '../../components/FieldBlock';

const s = t.balances.settle;

type Pair = Pick<Transfer, 'from' | 'to'>;

/** What "Choose a payment" has picked: a suggested transfer by its place, or another pair. */
interface PickState {
  chosen: number | 'other';
  other: Pair;
}

const samePair = (a: Pair, b: Pair) => a.from === b.from && a.to === b.to;
const pairKey = (x: Pair) => `${x.from}:${x.to}`;

/**
 * Where "Choose a payment" starts: `pair` as its suggested transfer or as another pair; with no
 * pair (or a suggested one), "another payment" is me paying the first other member.
 */
function startPick(view: BalanceView, ids: readonly string[], meId: string, pair: Pair | null) {
  const i = pair === null ? -1 : view.transfers.findIndex((x) => samePair(x, pair));
  const from = ids.includes(meId) ? meId : (ids[0] ?? '');
  const first = { from, to: ids.find((id) => id !== from) ?? '' };
  return { chosen: i >= 0 ? i : 'other', other: i >= 0 || pair === null ? first : pair } as const;
}

/** Settle up: who pays whom (partial is fine), the amount, then Mark as paid. */
export function SettleUp() {
  const g = useGroupView();
  const [params] = useSearchParams();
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
        <Notice>{s.noOthers}</Notice>
        <Link className="button button--secondary" to="/group">
          {t.common.backToBalances}
        </Link>
      </section>
    );
  }
  // The pair of a transfer card in the query, when both are members and differ.
  const query = { from: params.get('from') ?? '', to: params.get('to') ?? '' };
  const fixed = query.from !== query.to && ids.includes(query.from) && ids.includes(query.to);
  return <SettleForm g={g} ids={ids} fixed={fixed ? query : null} />;
}

function SettleForm({ g, ids, fixed }: { g: GroupView; ids: string[]; fixed: Pair | null }) {
  const { view } = g;
  const meId = g.who.memberId;
  const navigate = useNavigate();
  // The transfer card's pair, else the first suggested transfer, else me and another.
  const [pair, setPair] = useState<Pair>(
    () => fixed ?? view.transfers[0] ?? startPick(view, ids, meId, null).other,
  );
  // "Choose a payment" over the form, while open: what it has picked so far.
  const [picking, setPicking] = useState<PickState | null>(null);
  // A new payment has its ID from the start, so photos picked in the form can name their owner.
  const [paymentId] = useState(newId);
  const suggested = view.transfers.find((x) => samePair(x, pair));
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
  // Nothing left to pay and no pair from a transfer card: no form to fill in. Checked after the
  // form's hooks, so a payment that settles everything does not drop the form mid-save.
  if (view.transfers.length === 0 && fixed === null) {
    return (
      <section aria-labelledby="screen-title" className="settle settle--screen">
        <PageHeader title={t.common.settleUp} backTo="/group" backLabel={t.common.backToBalances} />
        <SettledState g={g} />
      </section>
    );
  }
  const index = view.transfers.findIndex((x) => samePair(x, pair));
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
                onClick={() => setPicking(startPick(view, ids, meId, pair))}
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
        </form>
      </section>
      {/* Kept mounted while Settle up shows, so photos picked there stay with the payment. */}
      <SettlePick
        picking={picking}
        view={view}
        meId={meId}
        ids={ids}
        pair={pair}
        onPick={setPicking}
        form={form}
        photos={
          <PhotoSection
            groupId={g.who.groupId}
            memberId={meId}
            state={g.state}
            ownerType="settlement"
            ownerId={paymentId}
            draft
          />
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
          // What it waits for (board SettleUpNoAmount).
          <p className="empty-line">
            {amount.minor === null ? s.previewNeedsAmount : s.previewNeedsRate}
          </p>
        ) : null}
      </div>
    </section>
  );
}

/** Both avatars with a dashed arrow, and "Marta pays Ines" (board SettleUp). */
function PairHead({ g, pair }: { g: GroupView; pair: Pair }) {
  const name = g.view.nameOf;
  return (
    <div className="settle__pair-head">
      <div className="settle__avatars" aria-hidden="true">
        <MemberAvatar name={name(pair.from)} index={g.tones.get(pair.from) ?? 0} size="pair" />
        <span className="settle__arrow" />
        <MemberAvatar name={name(pair.to)} index={g.tones.get(pair.to) ?? 0} size="pair" />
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
 * than owed "Ines is owed €188.01. This is €11.99 more." (board SettleUpOver); then the currency.
 */
function AmountBlock(props: {
  form: PaymentForm;
  view: BalanceView;
  suggested: Transfer | undefined;
}) {
  const { form, view, suggested } = props;
  const { minor } = form.amount;
  const over = form.preview?.over;
  const money = (n: number) => formatAmount(n, view.currency);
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
        <p className="settle__over" role="status">
          {s.overPill(
            view.nameOf(over.id),
            over.who === 'to',
            over.owed > 0 ? money(over.owed) : null,
            money(over.more),
          )}
        </p>
      ) : partial ? (
        <p className="settle__amount-hint">
          {s.partOf} <strong>{money(suggested.amount)}</strong> ·{' '}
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
  const money = (n: number) => formatSigned(n, view.currency);
  const people = [
    [pair.from, preview.fromAfter],
    [pair.to, preview.toAfter],
  ] as const;
  return (
    <>
      <ul className="settle-after__people">
        {people.map(([id, after]) => (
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
              key={pairKey(x)}
              className={
                samePair(x, pair)
                  ? 'settle-after__transfer settle-after__transfer--rest'
                  : 'settle-after__transfer'
              }
            >
              <span>
                {s.arrow(view.nameOf(x.from), view.nameOf(x.to))}
                {samePair(x, pair) ? ` · ${s.restOfThis}` : ''}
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
function OverSheet({
  over,
  view,
  pair,
  amount,
  form,
}: NonNullable<PaymentForm['overConfirm']> & { view: BalanceView; pair: Pair; form: PaymentForm }) {
  const uid = useId();
  const { rootRef, keepRef, onKeyDown } = useModal(form.cancelConfirm, form.busy);
  const money = (n: number) => formatAmount(n, view.currency);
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
          {s.arrow(view.nameOf(pair.from), view.nameOf(pair.to))}
        </span>
        <span className="delete-sheet__amount">{amount}</span>
      </div>
      <p id={`${uid}-body`} className="delete-sheet__body">
        {(over.who === 'to' ? s.overSheetTo : s.overSheetFrom)(
          view.nameOf(over.id),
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
        {s.overSheetYes(amount)}
      </button>
    </BottomSheet>
  );
}

/** Everyone is settled (board SettleUpSettled): the check, the last payment, View payments. */
function SettledState({ g }: { g: GroupView }) {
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
            removePhoto(g.who, item.photo.id, null).catch(reportError);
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

/**
 * Choose a payment (board SettleUpPick), opened from "1 of 3": the suggested transfers as radios,
 * or any member paying any member; "With the payment", its currency and photos. "Use this payment"
 * goes back with the pair; the amount is set there. Hidden while `picking` is null, but mounted,
 * so the photos stay.
 */
function SettlePick(props: {
  picking: PickState | null;
  view: BalanceView;
  meId: string;
  ids: readonly string[];
  pair: Pair;
  onPick: (pick: PickState) => void;
  form: PaymentForm;
  photos: ReactNode;
  onBack: () => void;
  onUse: (pair: Pair) => void;
}) {
  const { view, meId, form } = props;
  const open = props.picking !== null;
  const pick = props.picking ?? startPick(view, props.ids, meId, props.pair);
  const picked = pick.chosen === 'other' ? pick.other : (view.transfers[pick.chosen] ?? pick.other);
  const role = (x: Pair) => (x.from === meId ? s.youPay : x.to === meId ? s.paysYou : null);
  const text = (main: ReactNode, sub: ReactNode, id?: string) => (
    <span className="settle-pick__text">
      <span id={id}>{main}</span>
      {sub === null ? null : <span className="settle-pick__sub">{sub}</span>}
    </span>
  );
  return (
    <section aria-labelledby="screen-title" className="settle settle-pick" hidden={!open}>
      {open ? (
        <PageHeader title={s.pickTitle} backLabel={t.common.backToBalances} onBack={props.onBack} />
      ) : null}
      {view.transfers.length > 0 ? (
        <>
          <h2 id="pick-suggested" className="settle-pick__head">
            {s.pickSuggested}
          </h2>
          <div role="radiogroup" aria-labelledby="pick-suggested" className="settle-pick__card">
            {view.transfers.map((x, i) => (
              <label key={pairKey(x)} className="settle-pick__row">
                <input
                  type="radio"
                  name="settle-pick"
                  checked={pick.chosen === i}
                  onChange={() => props.onPick({ ...pick, chosen: i })}
                />
                {text(s.arrow(view.nameOf(x.from), view.nameOf(x.to)), role(x))}
                <span className="settle-pick__amount">{formatAmount(x.amount, view.currency)}</span>
              </label>
            ))}
          </div>
        </>
      ) : null}
      <h2 className="settle-pick__head">{s.pickOther}</h2>
      <div className="settle-pick__pair">
        {(['from', 'to'] as const).map((side) => (
          <FieldBlock key={side} id={`settle-${side}`} label={t.common[side]}>
            {() => (
              <span className="settle-pick__select">
                <Dropdown
                  id={`settle-${side}`}
                  className="input dropdown-field"
                  value={picked[side]}
                  options={view.rows.map((r) => r.memberId)}
                  name={(id) => view.rows.find((r) => r.memberId === id)?.name ?? ''}
                  onChange={(id) =>
                    props.onPick({ chosen: 'other', other: { ...picked, [side]: id } })
                  }
                />
              </span>
            )}
          </FieldBlock>
        ))}
      </div>
      <p className="field__hint">{s.pickOtherHint}</p>
      <FieldError>{picked.from === picked.to && s.sameMember}</FieldError>
      <h2 className="settle-pick__head">{s.pickWith}</h2>
      <div className="settle-pick__card">
        <div className="settle-pick__row">
          {text(s.otherCurrency, s.otherCurrencyHint, 'settle-pick-currency')}
          <CurrencyPicker
            id="settle-pick-currency-button"
            pill
            value={form.currency}
            onChange={form.setCurrency}
          />
        </div>
      </div>
      {props.photos}
      <div className="form-actions">
        <button
          type="button"
          className="button button--block"
          disabled={picked.from === picked.to}
          onClick={() => props.onUse(picked)}
        >
          {s.usePayment}
        </button>
      </div>
    </section>
  );
}
