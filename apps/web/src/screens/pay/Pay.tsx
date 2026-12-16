import { useEffect, useRef, useState } from 'react';
import { PROVIDER_ORDER, paymentOptions, suggestHandle, type PaymentResult } from '@balance/core';
import { useLiveQuery } from '../../db/live';
import { useNavigate, useSearchParams } from '../../app/router';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { LinkPill } from '../../components/LinkPill';
import { UkBankWay } from './UkBankWay';
import { PageHeader } from '../../components/PageHeader';
import { amountToInputText, formatAmount, formatWithBase } from '../../features/currency/format';
import { navigateUp } from '../../features/navigation/up';
import {
  handleChangeNeedsNotice,
  lastHandleChange,
  readAmount,
} from '../../features/settlements/model';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { loadEvents, loadOutbox } from '../../group/local';
import { t } from '../../i18n';
import { RateSection } from '../expenses/RateSection';
import {
  AmountField,
  amountError,
  useGroupView,
  usePaymentForm,
  type GroupView,
  type PaymentForm,
} from '../balances/shared';
import { FieldError } from '../../components/Notice';
import '../../styles/balances.css';
import '../../styles/settle-up.css';

/** Pay: a payment app for a suggested transfer, then "Mark as paid?" (F11, F12, D22). */
export function Pay() {
  const s = t.pay.screen;
  const g = useGroupView();
  const [params] = useSearchParams();
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const ids = g?.view.rows.map((r) => r.memberId) ?? [];
  const known = from !== to && ids.includes(from) && ids.includes(to);
  return (
    <section aria-labelledby="screen-title" className="settle">
      <PageHeader title={s.title} backTo="/group" backLabel={t.common.backToBalances} />
      {g === null ? null : known ? (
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
  const [opened, setOpened] = useState(false);
  const [asking, setAsking] = useState(false);
  const promptRef = useRef<HTMLHeadingElement>(null);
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
  // The log, to tell who last changed the payee's details. The options wait for it (T2).
  const history = useLiveQuery(
    async () => ({
      events: await loadEvents(g.who.groupId),
      outbox: await loadOutbox(g.who.groupId),
    }),
    [g.who.groupId],
  );
  const options =
    send.minor === null || history === undefined
      ? null
      : paymentOptions(handles, {
          amount: send.minor,
          currency: form.currency,
          note: s.linkNote,
          payeeName: view.nameOf(to),
        });
  // Several UK accounts show as one way to pay, each a row (the options keep the handles' order).
  const ukAccounts = handles.filter(
    (h, i) => h.provider === 'uk_bank' && options?.[i]?.ok === true,
  );
  const firstUk = options?.find((o) => o.ok && o.provider === 'uk_bank');
  // The detail whose "Use for" category holds most of what is owed; its way comes first.
  const usable = handles.filter((_, i) => options?.[i]?.ok === true);
  const pick = suggestHandle(g.state, usable, from, to);
  const order =
    pick === null
      ? PROVIDER_ORDER
      : [pick.provider, ...PROVIDER_ORDER.filter((p) => p !== pick.provider)];

  // After a payment app opened, ask "Mark as paid?" when this page is visible again.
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
          <ChangeNotice g={g} payeeId={to} history={history} />
        ) : (
          <p className="notice">{s.noHandles(view.nameOf(to))}</p>
        )}
        {options ? (
          <ul className="pay__ways">
            {order
              .flatMap((p) => options.filter((o) => o.provider === p))
              .map((option) =>
                option.ok && option.kind === 'copy' && option.field === 'uk_bank' ? (
                  option === firstUk ? (
                    <li key={option.provider} className="pay__way" data-provider="uk_bank">
                      <UkBankWay
                        accounts={ukAccounts}
                        suggested={pick?.provider === 'uk_bank' ? pick : null}
                        iban={handles.find((h) => h.provider === 'iban')?.value}
                      />
                    </li>
                  ) : null
                ) : (
                  <Way
                    key={option.provider}
                    option={option}
                    suggested={pick?.provider === option.provider}
                    currency={form.currency}
                    onOpen={() => setOpened(true)}
                  />
                ),
              )}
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
            form.markPaid();
          }}
        >
          <h2 id="pay-prompt-title" ref={promptRef} tabIndex={-1}>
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
            <button
              type="button"
              className="button button--secondary"
              onClick={() => {
                setAsking(false);
                form.cancelConfirm();
              }}
            >
              {s.notYet}
            </button>
            <button type="submit" className="button" disabled={form.busy}>
              {form.confirming ? s.overYes : s.yes}
            </button>
          </div>
          {form.amount.minor !== null && form.foreign && form.baseMinor !== null ? (
            <p className="field__hint">
              {formatWithBase(form.amount.minor, form.currency, form.baseMinor, view.currency)}
            </p>
          ) : null}
        </form>
      ) : (
        <div className="settle__actions">
          <button type="button" className="button button--block" onClick={() => setAsking(true)}>
            {t.common.markAsPaid}
          </button>
        </div>
      )}
    </>
  );
}

/** The rate alert, the transfers left, the overpayment warning and the save failure. */
function PromptNotes({ form }: { form: PaymentForm }) {
  const ok = form.amount.minor !== null;
  return (
    <>
      <FieldError>
        {form.attempted && form.rateBlocked && ok && t.currency.settle.needsRate}
      </FieldError>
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

type History = {
  events: Parameters<typeof lastHandleChange>[0];
  outbox: Parameters<typeof lastHandleChange>[1];
};

/**
 * Who last changed the payee's payment details and when, always shown (D52 fix C). A warning
 * when someone else, or the payee lately, changed them (security review T2).
 */
function ChangeNotice(props: { g: GroupView; payeeId: string; history: History | undefined }) {
  const s = t.pay.screen;
  const { g, history } = props;
  const change = history && lastHandleChange(history.events, history.outbox, props.payeeId);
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

/** One way to pay: a link that opens the app, details to copy, or why it cannot take this. */
function Way({
  option,
  currency,
  suggested,
  onOpen,
}: {
  option: PaymentResult;
  /** Tagged: its "Use for" category holds most of what is owed. */
  suggested: boolean;
  currency: string;
  onOpen: () => void;
}) {
  const s = t.pay.screen;
  const name = t.pay.providers[option.provider];
  const [copied, setCopied] = useState<string>('');
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(s.copied);
    } catch {
      setCopied(s.copyFailed);
    }
  }
  let body;
  if (!option.ok) {
    const r = s.refusal;
    const reason = option.reason;
    body = (
      <p className="field__hint">
        {reason === 'currency_not_supported'
          ? r.currency_not_supported(name, currency)
          : reason === 'handle_invalid'
            ? r.handle_invalid(name)
            : r[reason]}
      </p>
    );
  } else if (option.kind === 'link') {
    body = (
      <>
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
      </>
    );
  } else {
    const { epc } = option;
    body = (
      <>
        <LinkPill
          link={option.value}
          label={name}
          copyLabel={option.field === 'iban' ? s.copyIban : s.copyDetails}
          copied={s.copied}
          copyFailed={s.copyFailed}
          tapHint={s.tapToCopy}
        />
        {epc === null ? null : (
          <>
            <button
              type="button"
              className="button button--secondary"
              onClick={() => void copy(epc)}
            >
              {s.copyEpc}
            </button>
            <p role="status" className="field__hint">
              {copied}
            </p>
          </>
        )}
        {epc === null ? null : <p className="field__hint">{s.epcHint}</p>}
      </>
    );
  }
  return (
    <li className="pay__way" data-provider={option.provider}>
      {suggested ? (
        <p className="field__label">
          {name} <span className="badge badge--accent">{t.common.suggested}</span>
        </p>
      ) : null}
      {body}
    </li>
  );
}
