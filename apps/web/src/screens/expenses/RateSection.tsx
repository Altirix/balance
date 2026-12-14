import { useEffect, useState } from 'react';
import { formatAmount } from '../../features/currency/format';
import {
  baseTotalOf,
  cleanRateText,
  invertedRateText,
  rateErrorMessage,
  rateLine,
  shortRate,
} from '../../features/currency/rate-text';
import { useRateDirection, type RateDirection } from '../../features/currency/rate-direction';
import type { DraftRate } from '../../features/currency/use-rate';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import '../../styles/currency.css';
import { RatePair } from './RatePair';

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
  /** The day the rate is for (the expense date), named by a provisional rate. Default: today. */
  date?: string;
  /** True after a save attempt: shows the "enter a rate" error. */
  attempted: boolean;
}

/** "euros", "British pounds": the currency's name in a sentence. */
function currencyNameOf(code: string): string {
  try {
    const parts = new Intl.NumberFormat('en', {
      style: 'currency',
      currency: code,
      currencyDisplay: 'name',
    }).formatToParts(2);
    return parts.find((p) => p.type === 'currency')?.value ?? code;
  } catch {
    return code;
  }
}

/**
 * The rate card of a form in a foreign currency (F04; boards AddExpenseRate, AddExpenseRateOwn,
 * AddExpenseRateProvisional, SettleUpCurrency): "In euros €37.78", the rate with its date or
 * source and "Own rate"; a provisional rate adds ≈ and an amber note. With an own rate (or no
 * rate on the device) the card holds "My rate: 1 GBP =" and the field instead. Rates read with the
 * group currency pinned to 1; a tap on the pair flips them (rate-direction.ts). Nothing for the
 * group currency.
 */
export function RateSection(props: RateSectionProps) {
  const { rate, manual, manualOpen } = props;
  const fieldId = `${props.id}-own`;
  const direction = useRateDirection();
  // Opening the field by hand moves focus into it.
  useEffect(() => {
    if (manualOpen) document.getElementById(fieldId)?.focus();
  }, [manualOpen, fieldId]);
  if (rate.status === 'same') return null;
  const fieldOpen = props.manualOpen || manual !== '' || rate.status === 'needs-manual';
  return (
    <section className="rate-box" aria-labelledby={`${props.id}-title`} id={props.id}>
      <h2 id={`${props.id}-title`} className="sr-only">
        {t.currency.rate.title}
      </h2>
      {fieldOpen ? (
        <OwnRate key={direction} {...props} fieldId={fieldId} direction={direction} />
      ) : (
        <AutoRate {...props} direction={direction} />
      )}
    </section>
  );
}

/** The converted total, or null while there is none. */
function convertedOf(props: RateSectionProps): string | null {
  const { rate, total } = props;
  if (rate.status !== 'ready' || total === null) return null;
  const converted = baseTotalOf(total, rate.rate, props.currency, props.baseCurrency);
  return converted.ok ? formatAmount(converted.amount, props.baseCurrency) : null;
}

/** "In euros  €37.78": the visible row, and the sentence a screen reader hears. */
function ConvertedRow(props: RateSectionProps & { approx: boolean }) {
  const r = t.currency.rate;
  const { rate, total } = props;
  const amount = convertedOf(props);
  const failed =
    rate.status === 'ready' && total !== null
      ? baseTotalOf(total, rate.rate, props.currency, props.baseCurrency)
      : null;
  return (
    <div aria-live="polite">
      <p className="rate-box__row" aria-hidden="true">
        <span className="rate-box__label">{r.inCurrency(currencyNameOf(props.baseCurrency))}</span>
        <span className="rate-box__amount">
          {amount === null ? '' : `${props.approx ? '≈ ' : ''}${amount}`}
        </span>
      </p>
      {amount === null ? null : <p className="sr-only">{r.converted(amount)}</p>}
      {rate.status === 'loading' ? <p className="field__hint">{r.loading}</p> : null}
      {failed?.ok === false ? (
        <p className="field__error">{rateErrorMessage(failed.code)}</p>
      ) : null}
    </div>
  );
}

/** The automatic rate: converted row, the rate line and "Own rate", a provisional note. */
function AutoRate(props: RateSectionProps & { direction: RateDirection }) {
  const r = t.currency.rate;
  const { rate, currency, baseCurrency, today, direction } = props;
  const provisional = rate.status === 'ready' && rate.source === 'provisional';
  const line =
    rate.status === 'ready' ? rateLine(rate, currency, baseCurrency, today, direction) : null;
  return (
    <>
      <ConvertedRow {...props} approx={provisional} />
      <div className="rate-box__line">
        {line === null ? <span /> : <RatePair text={line} />}
        <button
          type="button"
          className="rate-box__link"
          aria-label={r.ownRate}
          aria-expanded={false}
          onClick={() => props.onManualOpen(true)}
        >
          {r.ownShort}
        </button>
      </div>
      {provisional ? (
        <p className="rate-box__provisional">
          {r.provisionalPill(formatShortDate(props.date ?? today, today))}
        </p>
      ) : null}
    </>
  );
}

/** The field's text for a stored (foreign → group) rate, read the way the person reads rates. */
function typedOf(manual: string, direction: RateDirection): string {
  if (direction === 'foreign-first' || manual === '') return manual;
  const inverted = invertedRateText(manual);
  return inverted === null ? manual : shortRate(inverted);
}

/**
 * "My rate: 1 GBP = [ 1.085 USD ]", the converted row and "Use the automatic rate". The field
 * reads like the pair; what goes to the draft is always the stored direction, foreign → group.
 */
function OwnRate(props: RateSectionProps & { fieldId: string; direction: RateDirection }) {
  const r = t.currency.rate;
  const { rate, manual, currency, baseCurrency, fieldId, direction } = props;
  const [typed, setTyped] = useState(() => typedOf(manual, direction));
  const groupFirst = direction === 'group-first';
  const [first, second] = groupFirst ? [baseCurrency, currency] : [currency, baseCurrency];
  const needsManual = rate.status === 'needs-manual';
  const invalid = rate.status === 'manual-invalid' ? rateErrorMessage(rate.code) : null;
  const missing = needsManual && props.attempted ? r.needsManual : null;
  const error = invalid ?? missing;
  const hintId = `${fieldId}-hint`;
  return (
    <>
      <div className="rate-box__own">
        <RatePair text={r.ownRateLead(first)} className="rate-box__lead" />
        <span className="rate-box__input" data-invalid={error === null ? undefined : true}>
          <input
            id={fieldId}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            aria-label={r.ownRateLabel(first, second)}
            aria-invalid={error === null ? undefined : true}
            aria-describedby={error === null && !needsManual ? undefined : hintId}
            value={typed}
            onChange={(e) => {
              const text = cleanRateText(e.target.value);
              setTyped(text);
              props.onManual(groupFirst ? (invertedRateText(text) ?? text) : text);
            }}
          />
          <span aria-hidden="true">{second}</span>
        </span>
      </div>
      {error === null && !needsManual ? null : (
        <p id={hintId} className={error === null ? 'field__hint' : 'field__error'}>
          {error ?? r.needsManual}
        </p>
      )}
      <ConvertedRow {...props} approx={false} />
      {needsManual ? null : (
        <button
          type="button"
          className="rate-box__link rate-box__link--start"
          aria-expanded
          aria-controls={fieldId}
          onClick={() => {
            props.onManual('');
            props.onManualOpen(false);
          }}
        >
          {r.useAutomatic}
        </button>
      )}
    </>
  );
}
