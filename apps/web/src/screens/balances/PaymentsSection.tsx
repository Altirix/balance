import { Link } from '../../app/router';
import { formatShortDate } from '../../group/format';
import { formatWithBase } from '../../features/currency/format';
import { PageHeader } from '../../components/PageHeader';
import { ProvisionalMark } from '../../components/ProvisionalMark';
import { ChevronRightIcon } from '../../components/icons';
import type { PaymentItem } from '../../features/settlements/view';
import { t } from '../../i18n';
import { RECENT_PAYMENTS } from './collapse';
import type { PaymentLinkState } from './PaymentDetail';

interface PaymentsSectionProps {
  payments: readonly PaymentItem[];
  currency: string;
  today: string;
}

/** "Ben paid Ana £25.00": the line of a payment, in its own currency with the group amount. */
export function paymentLineOf(payment: PaymentItem, baseCurrency: string): string {
  return t.balances.paymentLine(
    payment.fromName,
    payment.toName,
    formatWithBase(payment.amount, payment.currency, payment.baseAmount, baseCurrency),
  );
}

/**
 * Payments on the home screen: the latest three as compact rows, then a link to all of them.
 * A row opens the payment (photos, edit, delete). With no payments the section is not shown.
 */
export function PaymentsSection({ payments, currency, today }: PaymentsSectionProps) {
  const s = t.balances;
  if (payments.length === 0) return null;
  return (
    <section aria-labelledby="payments-title" className="balances__section">
      <h2 id="payments-title">{t.common.payments}</h2>
      <PaymentRows
        payments={payments.slice(0, RECENT_PAYMENTS)}
        currency={currency}
        today={today}
      />
      {payments.length > RECENT_PAYMENTS ? (
        <Link className="button button--secondary button--block" to="/group?payments=all">
          {s.allPayments(payments.length)}
        </Link>
      ) : null}
    </section>
  );
}

interface PaymentsAllProps extends PaymentsSectionProps {
  /** Back to the home screen. */
  backTo: string;
}

/** Every payment, newest first, as compact rows. */
export function PaymentsAll({ payments, currency, today, backTo }: PaymentsAllProps) {
  const s = t.balances;
  return (
    <section aria-labelledby="screen-title" className="balances">
      <PageHeader title={t.common.payments} backTo={backTo} backLabel={t.common.backToBalances} />
      {payments.length === 0 ? (
        <p className="field__hint">{s.noPayments}</p>
      ) : (
        <PaymentRows payments={payments} currency={currency} today={today} from="all" />
      )}
    </section>
  );
}

interface PaymentRowsProps {
  payments: readonly PaymentItem[];
  currency: string;
  today: string;
  from?: PaymentLinkState['from'];
}

function PaymentRows({ payments, currency, today, from }: PaymentRowsProps) {
  const state: PaymentLinkState = from === undefined ? {} : { from };
  return (
    <ul className="payment-list">
      {payments.map((payment) => {
        const line = paymentLineOf(payment, currency);
        return (
          <li key={payment.record.id}>
            <Link
              className="payment-row"
              to={`/group?payment=${encodeURIComponent(payment.record.id)}`}
              state={state}
              aria-label={t.balances.openPayment(line)}
            >
              <span className="payment-row__line">{line}</span>
              <span className="payment-row__date">
                {formatShortDate(payment.date, today)}
                {payment.provisional ? <ProvisionalMark /> : null}
              </span>
              <ChevronRightIcon className="payment-row__chevron" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
