import type { Transfer } from '@balance/core';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { MoneyField } from '../../components/form/fields';
import { MemberAvatar } from '../../components/MemberAvatar';
import { amountToInputText, formatAmount } from '../../components/money';
import type { GroupView } from '../../features/settlements/group-view';
import type { BalanceView } from '../../features/settlements/model';
import type { PaymentForm } from '../../features/settlements/payment-form';
import { t } from '../../i18n';
import '../../styles/settle-up.css';

const s = t.balances.settle;

/* The head of a payment, shared by Settle up and Pay: who pays whom, then the amount. */

/** Both avatars with a dashed arrow, and "Marta pays Ines" (board SettleUp). */
export function PairHead({ g, pair }: { g: GroupView; pair: Pick<Transfer, 'from' | 'to'> }) {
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
export function AmountBlock(props: {
  /** Id prefix of the amount and the currency. */
  id: string;
  form: PaymentForm;
  /** The field's message; Pay leaves it to "Mark as paid?" while that asks. */
  error?: string | null;
  view: BalanceView;
  suggested: Transfer | undefined;
}) {
  const { id, form, view, suggested, error = form.error } = props;
  const { minor } = form.amount;
  const over = form.preview?.over;
  const money = (n: number) => formatAmount(n, view.currency);
  const partial =
    suggested && form.currency === view.currency && minor !== null && minor < suggested.amount;
  const zero = form.amount.problem === 'zero' || form.amount.problem === 'negative';
  return (
    <div className={zero ? 'amount-hero amount-hero--zero' : 'amount-hero'}>
      <MoneyField
        id={`${id}-amount`}
        label={s.amountLabel}
        currency={form.currency}
        value={form.text}
        onChange={form.setText}
        error={error}
      />
      {error !== null ? null : over ? (
        <p className="settle__over" role="status">
          {s.overPill(
            view.nameOf(over.id),
            over.who === 'to',
            over.owed > 0 ? money(over.owed) : null,
            money(over.more),
          )}
        </p>
      ) : partial ? (
        <p className="amount-hero__hint">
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
        <p className="amount-hero__hint">{s.changeHint}</p>
      )}
      <CurrencyPicker
        id={`${id}-currency`}
        pill
        value={form.currency}
        onChange={form.setCurrency}
      />
    </div>
  );
}
