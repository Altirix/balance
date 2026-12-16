import { RANGE_KEYS, type RangeKey } from '../features/summary';
import { t } from '../i18n';
import '../styles/period.css';

interface PeriodControlProps {
  value: RangeKey;
  label: string;
  onChange: (key: RangeKey) => void;
}

/**
 * The period choice shared by Summaries and Export: This month, Last month, This year, All time,
 * Custom, in that order, as one segmented row. The row scrolls sideways when it is too narrow.
 */
export function PeriodControl({ value, label, onChange }: PeriodControlProps) {
  return (
    <div className="period-control" role="group" aria-label={label}>
      {RANGE_KEYS.map((k) => (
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
