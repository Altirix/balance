import { baseTotalOf } from '../currency/rate-text';
import { useDraftRate, type DraftRate } from '../currency/use-rate';

export interface ForeignPaymentInput {
  /** The typed payment in minor units of `currency`, or null while it is not a valid amount. */
  minor: number | null;
  /** The currency of the payment. */
  currency: string;
  /** The group currency. */
  baseCurrency: string;
  /** Today in the group time zone. */
  date: string;
  /** What the member typed in "Enter my own rate". Empty for the automatic rate. */
  manual: string;
}

export interface ForeignPaymentState {
  rate: DraftRate;
  /** The ready rate, or null. */
  rateReady: Extract<DraftRate, { status: 'ready' }> | null;
  /** True when the payment is in another currency than the group currency. */
  foreign: boolean;
  /** The payment in base minor units, which the balances use. Null when it is not known yet. */
  baseMinor: number | null;
  /** True when the payment is foreign and has no usable rate. */
  rateBlocked: boolean;
}

/**
 * The foreign currency rule of a payment (F04, docs/04 section 5.1): the rate of this device and
 * the base amount. Settle up and Pay both use it.
 */
export function useForeignPayment(input: ForeignPaymentInput): ForeignPaymentState {
  const { minor, currency, baseCurrency, date, manual } = input;
  const rate = useDraftRate({ date, currency, baseCurrency, manual });
  const foreign = currency !== baseCurrency;
  const rateReady = rate.status === 'ready' ? rate : null;
  const base =
    minor === null
      ? null
      : !foreign
        ? ({ ok: true, amount: minor } as const)
        : rateReady === null
          ? null
          : baseTotalOf(minor, rateReady.rate, currency, baseCurrency);
  const baseMinor = base?.ok === true ? base.amount : null;
  const rateBlocked = foreign && (rateReady === null || (base !== null && !base.ok));
  return { rate, rateReady, foreign, baseMinor, rateBlocked };
}
