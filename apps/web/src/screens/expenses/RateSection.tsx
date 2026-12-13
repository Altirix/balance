import { useEffect } from 'react';
import { ClockIcon } from '../../components/ProvisionalMark';
import { formatAmount } from '../../features/currency/format';
import {
  baseTotalOf,
  cleanRateText,
  rateErrorMessage,
  rateLine,
} from '../../features/currency/rate-text';
import type { DraftRate } from '../../features/currency/use-rate';
import { t } from '../../i18n';
import { MoneyField } from './fields';
import '../../styles/currency.css';

interface RateSectionProps {
  id: string;
  /** Currency of the amount. */
  currency: string;
  /** Group currency. */
  baseCurrency: string;
  rate: DraftRate;
  /** Total in minor units of `currency`, or null while it is not valid. */
  total: number | null;
  /** Text of the own rate. */
  manual: string;
  onManual: (text: string) => void;
  /** True when the person opened the own-rate field. */
  manualOpen: boolean;
  onManualOpen: (open: boolean) => void;
  /** `YYYY-MM-DD` of today in the group time zone, for the short rate date. */
  today: string;
  /** True after a save attempt: shows the "enter a rate" error. */
  attempted: boolean;
}

/**
 * The rate part of a form in a foreign currency (F04, docs/05 flow d): the rate line with its
 * source, the provisional mark, the converted total, and "Enter my own rate". It shows nothing
 * for the group currency.
 */
export function RateSection(props: RateSectionProps) {
  const r = t.currency.rate;
  const { rate, currency, baseCurrency, manual, manualOpen } = props;
  const fieldId = `${props.id}-own`;
  // Opening the field by hand moves focus into it.
  useEffect(() => {
    if (manualOpen) document.getElementById(fieldId)?.focus();
  }, [manualOpen, fieldId]);
  if (rate.status === 'same') return null;

  const needsManual = rate.status === 'needs-manual';
  const fieldOpen = props.manualOpen || manual !== '' || needsManual;
  const invalid = rate.status === 'manual-invalid' ? rateErrorMessage(rate.code) : null;
  const missing = needsManual && props.attempted ? r.needsManual : null;
  const fieldError = invalid ?? missing;

  return (
    <section className="card rate-card" aria-labelledby={`${props.id}-title`} id={props.id}>
      <h2 id={`${props.id}-title`} className="card__title">
        {r.title}
      </h2>
      <RateStatus
        rate={rate}
        currency={currency}
        baseCurrency={baseCurrency}
        today={props.today}
        total={props.total}
      />

      {fieldOpen ? (
        <MoneyField
          id={fieldId}
          label={r.ownRateLabel(currency, baseCurrency)}
          unit={baseCurrency}
          hint={r.ownRateHint}
          value={manual}
          onChange={(text) => props.onManual(cleanRateText(text))}
          error={fieldError}
        />
      ) : null}
      {needsManual && manual === '' ? null : (
        <button
          type="button"
          className="button button--secondary"
          aria-expanded={fieldOpen}
          aria-controls={fieldOpen ? fieldId : undefined}
          onClick={() => {
            if (fieldOpen) {
              props.onManual('');
              props.onManualOpen(false);
            } else {
              props.onManualOpen(true);
            }
          }}
        >
          {fieldOpen ? r.useAutomatic : r.ownRate}
        </button>
      )}
    </section>
  );
}

interface RateStatusProps {
  rate: DraftRate;
  currency: string;
  baseCurrency: string;
  today: string;
  total: number | null;
}

/** The rate line, provisional note, "enter a rate" hint, and the converted total, read politely. */
function RateStatus({ rate, currency, baseCurrency, today, total }: RateStatusProps) {
  const r = t.currency.rate;
  const converted =
    rate.status === 'ready' && total !== null
      ? baseTotalOf(total, rate.rate, currency, baseCurrency)
      : null;
  return (
    <div aria-live="polite" className="rate-card">
      {rate.status === 'loading' ? <p className="field__hint">{r.loading}</p> : null}
      {rate.status === 'ready' ? (
        <>
          <p className="rate-card__line">{rateLine(rate, currency, baseCurrency, today)}</p>
          {rate.source === 'provisional' ? (
            <p className="rate-card__provisional">
              <ClockIcon /> <span>{r.provisionalNote}</span>
            </p>
          ) : null}
        </>
      ) : null}
      {rate.status === 'needs-manual' ? <p className="field__hint">{r.needsManual}</p> : null}
      {converted?.ok === true ? (
        <p className="rate-card__converted">
          {r.converted(formatAmount(converted.amount, baseCurrency))}
        </p>
      ) : null}
      {converted?.ok === false ? (
        <p className="field__error">{rateErrorMessage(converted.code)}</p>
      ) : null}
    </div>
  );
}
