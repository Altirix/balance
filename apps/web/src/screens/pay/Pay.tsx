import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from '../../app/router';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { PayWays } from './PayWays';
import { PageHeader } from '../../components/PageHeader';
import { amountToInputText, formatAmount, formatWithBase } from '../../features/currency/format';
import { navigateUp } from '../../features/navigation/up';
import { useGroupView, type GroupView } from '../../features/settlements/group-view';
import { useHandleChange } from '../../features/settlements/handle-change';
import { payWays } from '../../features/settlements/pay';
import {
  handleChangeNeedsNotice,
  payTarget,
  readAmount,
  type HandleChange,
} from '../../features/settlements/model';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { RateSection } from '../../components/form/RateSection';
import {
  AmountField,
  amountError,
  usePaymentForm,
  type PaymentForm,
} from '../../components/form/payment-form';
import { FieldError, Notice } from '../../components/Notice';
import '../../styles/balances.css';
import '../../styles/settle-up.css';

/**
 * Where the member is with paying: `opened` once a payment app opened from here, `asking` while
 * "Mark as paid?" shows (after coming back from the app, or at once).
 */
interface Visit {
  opened: boolean;
  asking: boolean;
}

/** Pay: a payment app for a suggested transfer, then "Mark as paid?" (F11, F12, D22). */
export function Pay() {
  const s = t.pay.screen;
  const g = useGroupView();
  const [params] = useSearchParams();
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const target = g === null ? null : payTarget(g.view, g.who.memberId, from, to);
  // Pay opens only for a transfer this device's member owes (UI-7), and stays open once it did:
  // a payment that settles the transfer must not swap the form for the notice mid-save.
  const pair = `${from}>${to}`;
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  if (target === 'owed' && openedFor !== pair) setOpenedFor(pair);
  const open = target === 'owed' || openedFor === pair;
  return (
    <section aria-labelledby="screen-title" className="settle">
      <PageHeader title={s.title} backTo="/group" backLabel={t.common.backToBalances} />
      {g === null ? null : open ? (
        <PayForm g={g} from={from} to={to} />
      ) : (
        <p className="notice notice--info">{s.noTransfer}</p>
      )}
    </section>
  );
}

function PayForm({ g, from, to }: { g: GroupView; from: string; to: string }) {
  const s = t.pay.screen;
  const { view } = g;
  const navigate = useNavigate();
  const suggested = view.transfers.find((x) => x.from === from && x.to === to);
  const [sendTyped, setSendTyped] = useState<string | null>(null);
  const [visit, setVisit] = useState<Visit>({ opened: false, asking: false });
  // The amount of the link follows the suggested transfer until the member types; the amount
  // paid follows the amount of the link.
  const sendTextOf = (currency: string) =>
    sendTyped ??
    (suggested && currency === view.currency ? amountToInputText(suggested.amount, currency) : '');
  const form = usePaymentForm({
    g,
    from,
    to,
    id: 'pay',
    followed: sendTextOf,
    onSaved: () => navigateUp(navigate, '/group'),
  });
  const sendText = sendTextOf(form.currency);
  const send = readAmount(sendText, form.currency);
  const handles = g.state.members[to]?.data.payment_handles ?? [];
  // Who last changed the payee's details. The options wait for it (T2).
  const change = useHandleChange(g.who.groupId, to);
  const ways =
    send.minor === null || change === undefined
      ? null
      : payWays(g.state, from, to, {
          amount: send.minor,
          currency: form.currency,
          note: s.linkNote,
          payeeName: view.nameOf(to),
        });

  // After a payment app opened, ask "Mark as paid?" when this page is visible again.
  useEffect(() => {
    if (!visit.opened) return;
    const back = () => {
      if (document.visibilityState === 'visible') setVisit({ opened: true, asking: true });
    };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => {
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('focus', back);
    };
  }, [visit.opened]);

  return (
    <>
      <div className="card stack">
        <div>
          <h2 className="settle__pair">
            {t.balances.transferText(view.nameOf(from), view.nameOf(to))}
          </h2>
          <p className="field__hint">
            {suggested ? s.suggested(formatAmount(suggested.amount, view.currency)) : null}
          </p>
        </div>
        <AmountField
          id="pay-send"
          label={s.amountLabel}
          value={sendText}
          currency={form.currency}
          onChange={(value) => {
            setSendTyped(value);
            form.setText(null);
          }}
          error={sendTyped === null ? null : amountError(send.problem, form.currency)}
          hint={s.amountHint}
        />
        <div className="field">
          <CurrencyPicker
            id="pay-currency"
            label={t.currency.settle.currency}
            value={form.currency}
            onChange={(code) => {
              form.setCurrency(code);
              setSendTyped(null);
            }}
          />
        </div>
      </div>
      <section aria-labelledby="pay-ways-title" className="card stack">
        <h2 id="pay-ways-title">{s.waysTitle(view.nameOf(to))}</h2>
        {handles.length > 0 ? (
          <ChangeNotice g={g} payeeId={to} change={change ?? null} />
        ) : (
          <Notice>{s.noHandles(view.nameOf(to))}</Notice>
        )}
        {ways ? (
          <PayWays
            items={ways.items}
            suggested={ways.suggested}
            currency={form.currency}
            iban={ways.iban}
            onOpen={() => setVisit((v) => ({ ...v, opened: true }))}
          />
        ) : null}
        {visit.opened ? <p className="field__hint">{s.afterOpen}</p> : null}
      </section>
      {visit.asking ? (
        <PayPrompt
          form={form}
          baseCurrency={view.currency}
          onNotYet={() => {
            setVisit((v) => ({ ...v, asking: false }));
            form.cancelConfirm();
          }}
        />
      ) : (
        <div className="settle__actions">
          <button
            type="button"
            className="button button--block"
            onClick={() => setVisit((v) => ({ ...v, asking: true }))}
          >
            {t.common.markAsPaid}
          </button>
        </div>
      )}
    </>
  );
}

/** Focuses an element once, when it mounts: a stable ref, so later draws leave the focus be. */
function focusOnMount(element: HTMLElement | null) {
  element?.focus();
}

/** "Mark as paid?": the amount paid, its rate, and the save. Takes the focus when it shows. */
function PayPrompt(props: { form: PaymentForm; baseCurrency: string; onNotYet: () => void }) {
  const s = t.pay.screen;
  const { form } = props;
  return (
    <form
      className="card stack pay__prompt"
      noValidate
      aria-labelledby="pay-prompt-title"
      onSubmit={(e) => {
        e.preventDefault();
        form.markPaid(e.currentTarget);
      }}
    >
      <h2 id="pay-prompt-title" ref={focusOnMount} tabIndex={-1}>
        {s.promptTitle}
      </h2>
      <AmountField
        id="pay-amount"
        label={s.paidLabel}
        value={form.text}
        currency={form.currency}
        onChange={form.setText}
        error={form.error}
        hint={s.promptHint}
      />
      <RateSection {...form.rateProps} />
      <PromptNotes form={form} />
      <div className="button-row">
        <button type="button" className="button button--secondary" onClick={props.onNotYet}>
          {s.notYet}
        </button>
        <button type="submit" className="button" disabled={form.busy}>
          {form.confirming ? s.overYes : s.yes}
        </button>
      </div>
      {form.amount.minor !== null && form.foreign && form.baseMinor !== null ? (
        <p className="field__hint">
          {formatWithBase(form.amount.minor, form.currency, form.baseMinor, props.baseCurrency)}
        </p>
      ) : null}
    </form>
  );
}

/** The rate alert, the transfers left, the overpayment warning and the save failure. */
function PromptNotes({ form }: { form: PaymentForm }) {
  const ok = form.amount.minor !== null;
  return (
    <>
      <FieldError>{form.rateError}</FieldError>
      {form.preview && ok ? (
        <p aria-live="polite">{t.balances.settle.remaining(form.preview.remaining.length)}</p>
      ) : null}
      {form.confirming && ok ? (
        <p role="alert" className="warning">
          {t.pay.screen.overTitle}
        </p>
      ) : null}
      <FieldError>{form.failed && t.balances.settle.saveFailed}</FieldError>
    </>
  );
}

/**
 * Who last changed the payee's payment details and when, always shown (D52 fix C). A warning
 * when someone else, or the payee lately, changed them (security review T2).
 */
function ChangeNotice(props: { g: GroupView; payeeId: string; change: HandleChange | null }) {
  const s = t.pay.screen;
  const { g, change } = props;
  if (!change) return null;
  const author =
    (change.authorMemberId === null
      ? undefined
      : g.state.members[change.authorMemberId]?.data.name) ?? s.handlesChangedUnknown;
  const zone = g.state.group?.data.time_zone ?? 'UTC';
  const date = formatShortDate(dateInZone(zone, new Date(change.at)), g.today);
  if (!handleChangeNeedsNotice(change, props.payeeId, new Date())) {
    return <p className="field__hint">{s.handlesLastChanged(author, date)}</p>;
  }
  return (
    <div role="alert" className="notice notice--error pay__changed">
      <strong>{s.handlesChangedLabel}</strong>{' '}
      <span>{s.handlesChanged(author, date, g.view.nameOf(props.payeeId))}</span>
    </div>
  );
}
