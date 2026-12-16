import { useId, useMemo, useState, type ReactNode } from 'react';
import type { Transfer } from '@balance/core';
import { newId } from '@balance/schema';
import { useLiveQuery } from '../../db/live';
import { Link, useNavigate, useSearchParams } from '../../app/router';
import { BottomSheet } from '../../components/BottomSheet';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { CameraIcon, CheckIcon, CloseIcon } from '../../components/icons';
import { MemberAvatar } from '../../components/MemberAvatar';
import { PageHeader } from '../../components/PageHeader';
import { useModal } from '../../components/useModal';
import { getDb } from '../../db/schema';
import { photoRowsOf, releaseDrafts, removePhoto } from '../../features/attachments/local';
import { kickUploads } from '../../features/attachments/queue';
import {
  amountToInputText,
  currencyPrefix,
  formatAmount,
  formatSigned,
  formatWithBase,
} from '../../features/currency/format';
import { navigateUp } from '../../features/navigation/up';
import type { BalanceView, Over, PaymentPreview } from '../../features/settlements/model';
import { formatShortDate } from '../../group/format';
import { memberTones } from '../../group/local';
import { t } from '../../i18n';
import { PhotoSection } from '../attachments/PhotoSection';
import { photoItems, type Item } from '../attachments/photo-items';
import { usePhotoFile } from '../attachments/usePhotoFile';
import { MoneyField } from '../expenses/fields';
import { RateSection } from '../expenses/RateSection';
import { usePaymentForm, useGroupView, type GroupView, type PaymentForm } from './shared';
import '../../styles/balances.css';
import '../../styles/settle-up.css';
import '../../styles/delete-sheet.css';

type Pair = Pick<Transfer, 'from' | 'to'>;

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
        <p className="notice">{t.balances.settle.noOthers}</p>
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

/** I pay the first other member, for "Or record another payment". */
function firstOther(ids: readonly string[], meId: string): Pair {
  const from = ids.includes(meId) ? meId : (ids[0] ?? '');
  return { from, to: ids.find((id) => id !== from) ?? '' };
}

function SettleForm({ g, ids }: { g: GroupView; ids: string[] }) {
  const s = t.balances.settle;
  const { view } = g;
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const fixed = pairOf(params, ids);
  // From the transfer card in the query, else the first suggested transfer, else me and another.
  const [pair, setPair] = useState<Pair>(
    () => fixed ?? view.transfers[0] ?? firstOther(ids, g.who.memberId),
  );
  const [picking, setPicking] = useState(false);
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
      // The payment is queued: its photos may upload now. It never waits for them.
      await releaseDrafts(getDb(), paymentId);
      kickUploads(g.who.groupId);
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
  const { preview, amount } = form;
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
            form.markPaid();
          }}
        >
          <PairHead g={g} pair={pair} />
          <AmountBlock form={form} view={view} suggested={suggested} />
          <RateSection {...form.rateProps} />
          {form.attempted && form.rateBlocked && amount.minor !== null ? (
            <p role="alert" className="field__error">
              {t.currency.settle.needsRate}
            </p>
          ) : null}
          <Preview form={form} view={view} pair={pair} />
          <PickedPhotos g={g} ownerId={paymentId} />
          {form.confirming && preview?.over && form.baseMinor !== null && amount.minor !== null ? (
            <OverSheet
              over={preview.over}
              view={view}
              pair={pair}
              amount={formatWithBase(amount.minor, form.currency, form.baseMinor, view.currency)}
              form={form}
            />
          ) : null}
          <SettleFoot form={form} />
        </form>
      </section>
      {/* Kept mounted while Settle up shows, so photos picked there stay with the payment. */}
      <SettlePick
        open={picking}
        g={g}
        ids={ids}
        pair={pair}
        form={form}
        photos={
          <PhotoSection
            groupId={g.who.groupId}
            memberId={g.who.memberId}
            state={g.state}
            ownerType="settlement"
            ownerId={paymentId}
            draft
          />
        }
        onBack={() => setPicking(false)}
        onUse={(next) => {
          setPair(next);
          form.setText(null);
          setPicking(false);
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
          <p className="settle-after__empty">
            {amount.minor === null ? s.previewNeedsAmount : s.previewNeedsRate}
          </p>
        ) : null}
      </div>
    </section>
  );
}

/** What Mark as paid records, or why the save failed (board SettleUpFailed), and the button. */
function SettleFoot({ form }: { form: PaymentForm }) {
  const s = t.balances.settle;
  return (
    <div className="form-actions">
      {form.failed ? (
        <p role="alert" className="form-actions__problem">
          {s.saveFailed}
        </p>
      ) : (
        <p className="form-actions__summary">{t.sheets.settle.summary}</p>
      )}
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
  const tones = useMemo(() => memberTones(g.state), [g.state]);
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
        prefix={currencyPrefix(form.currency)}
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
        onClick={() => void form.save()}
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
        <Link className="button button--secondary button--block" to="/group?payments=all">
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
  const db = getDb();
  const rows = useLiveQuery(() => photoRowsOf(db, ownerId), [db, ownerId], []);
  const items = photoItems(rows, g.state.attachments, ownerId, g.who.groupId);
  if (items.length === 0) return null;
  return (
    <ul className="settle-photos" aria-label={t.attachments.section.title}>
      {items.map((item, i) => (
        <PhotoRow
          key={item.photo.id}
          item={item}
          number={i + 1}
          onRemove={() => void removePhoto(g.who, item.photo.id, null)}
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

/** "With the payment": a photo, and the currency it was paid in (board SettleUpPick). */
function WithPayment({ form, photos }: { form: PaymentForm; photos: ReactNode }) {
  const s = t.balances.settle;
  const [photosOpen, setPhotosOpen] = useState(false);
  const row = (text: ReactNode, sub: string) => (
    <span className="settle-pick__text">
      <span>{text}</span>
      <span className="settle-pick__sub">{sub}</span>
    </span>
  );
  return (
    <>
      <h2 className="settle-pick__head">{s.pickWith}</h2>
      <div className="settle-pick__card">
        <button
          type="button"
          className="settle-pick__row settle-pick__row--button"
          aria-expanded={photosOpen}
          onClick={() => setPhotosOpen(!photosOpen)}
        >
          {row(s.addPhoto, s.addPhotoHint)}
          <CameraIcon className="icon" />
        </button>
        <div hidden={!photosOpen} className="settle-pick__photos">
          {photos}
        </div>
        <div className="settle-pick__row">
          {row(<span id="settle-pick-currency">{s.otherCurrency}</span>, s.otherCurrencyHint)}
          <CurrencyPicker
            id="settle-pick-currency-button"
            pill
            value={form.currency}
            onChange={form.setCurrency}
          />
        </div>
      </div>
    </>
  );
}

interface SettlePickProps {
  /** Shown over Settle up. It stays mounted while hidden, so its photos stay. */
  open: boolean;
  g: GroupView;
  ids: string[];
  pair: Pair;
  form: PaymentForm;
  photos: ReactNode;
  onBack: () => void;
  onUse: (pair: Pair) => void;
}

/**
 * Choose a payment (board SettleUpPick), opened from "1 of 3": the suggested transfers as radios,
 * or any member paying any member; a photo and the currency of the payment. "Use this payment"
 * goes back with the pair; the amount is set there.
 */
function SettlePick(props: SettlePickProps) {
  const s = t.balances.settle;
  const { view } = props.g;
  const meId = props.g.who.memberId;
  const start = () => {
    const i = view.transfers.findIndex((x) => x.from === props.pair.from && x.to === props.pair.to);
    return {
      chosen: i >= 0 ? i : ('other' as const),
      other: i >= 0 ? firstOther(props.ids, meId) : props.pair,
    };
  };
  const [pick, setPick] = useState<{ chosen: number | 'other'; other: Pair }>(start);
  // Each time it opens, it starts from the payment Settle up shows.
  const [wasOpen, setWasOpen] = useState(props.open);
  if (props.open !== wasOpen) {
    setWasOpen(props.open);
    if (props.open) setPick(start());
  }
  const picked = pick.chosen === 'other' ? pick.other : (view.transfers[pick.chosen] ?? pick.other);
  const role = (x: Pair) => (x.from === meId ? s.youPay : x.to === meId ? s.paysYou : null);
  const row = (text: ReactNode, sub: string | null) => (
    <span className="settle-pick__text">
      <span>{text}</span>
      {sub === null ? null : <span className="settle-pick__sub">{sub}</span>}
    </span>
  );
  return (
    <section aria-labelledby="screen-title" className="settle settle-pick" hidden={!props.open}>
      {props.open ? (
        <PageHeader title={s.pickTitle} backLabel={t.common.backToBalances} onBack={props.onBack} />
      ) : null}
      {view.transfers.length > 0 ? (
        <>
          <h2 id="pick-suggested" className="settle-pick__head">
            {s.pickSuggested}
          </h2>
          <div role="radiogroup" aria-labelledby="pick-suggested" className="settle-pick__card">
            {view.transfers.map((x, i) => (
              <label key={`${x.from}:${x.to}`} className="settle-pick__row">
                <input
                  type="radio"
                  name="settle-pick"
                  checked={pick.chosen === i}
                  onChange={() => setPick({ ...pick, chosen: i })}
                />
                {row(s.arrow(view.nameOf(x.from), view.nameOf(x.to)), role(x))}
                <span className="settle-pick__amount">{formatAmount(x.amount, view.currency)}</span>
              </label>
            ))}
          </div>
        </>
      ) : null}
      <h2 className="settle-pick__head">{s.pickOther}</h2>
      <div className="settle-pick__pair">
        {(['from', 'to'] as const).map((side) => (
          <div key={side} className="field">
            <label className="field__label" htmlFor={`settle-${side}`}>
              {t.common[side]}
            </label>
            <span className="settle-pick__select">
              <select
                id={`settle-${side}`}
                className="input"
                value={picked[side]}
                onChange={(e) =>
                  setPick({ chosen: 'other', other: { ...picked, [side]: e.target.value } })
                }
              >
                {view.rows.map((r) => (
                  <option key={r.memberId} value={r.memberId}>
                    {r.name}
                  </option>
                ))}
              </select>
            </span>
          </div>
        ))}
      </div>
      <p className="field__hint">{s.pickOtherHint}</p>
      {picked.from === picked.to ? (
        <p role="alert" className="field__error">
          {s.sameMember}
        </p>
      ) : null}
      <WithPayment form={props.form} photos={props.photos} />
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
