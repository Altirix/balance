import { RANGE_KEYS, type RangeKey } from '../features/summary';
import { t } from '../i18n';
import '../styles/period.css';

interface PeriodControlProps {
  /** The chosen period; null when none is (a month opened from By month). */
  value: RangeKey | null;
  label: string;
  onChange: (key: RangeKey) => void;
  /** The periods offered, in order. Default: all five, with Custom (Export). */
  keys?: readonly RangeKey[];
}

/**
 * The period choice shared by Summaries and Export (board Summaries): a grey track with the chosen
 * period as a white thumb. Summaries offers four periods, Export adds Custom. The row scrolls
 * sideways when it is too narrow.
 */
export function PeriodControl({ value, label, onChange, keys = RANGE_KEYS }: PeriodControlProps) {
  return (
    <div className="period-control" role="group" aria-label={label}>
      {keys.map((k) => (
        <button
          key={k}
          type="button"
          className="period-control__option"
          aria-pressed={value === k}
          onClick={() => onChange(k)}
        >
          {t.summary.ranges[k]}
        </button>
      ))}
    </div>
  );
}
