import { SwapIcon } from '../../components/icons';
import { flipRateDirection } from '../../features/currency/rate-direction';
import { t } from '../../i18n';
import '../../styles/rate-pair.css';

/**
 * A rate pair people can tap to read the other way round ("1 GBP = 1.085 USD" ⇄
 * "1 USD = 0.9217 GBP"). The pick holds for every rate on this device.
 */
export function RatePair({ text, className }: { text: string; className?: string }) {
  return (
    <button
      type="button"
      className={`rate-pair${className === undefined ? '' : ` ${className}`}`}
      aria-label={t.currency.rate.flip(text)}
      onClick={flipRateDirection}
    >
      <span>{text}</span>
      <SwapIcon className="rate-pair__icon" />
    </button>
  );
}
