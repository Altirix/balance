import { RANGE_KEYS, type RangeKey } from '../features/summary';
import { t } from '../i18n';
import { Segments } from './Segments';

interface PeriodControlProps {
  /** The chosen period; null when none is (a month opened from By month). */
  value: RangeKey | null;
  label: string;
  onChange: (key: RangeKey) => void;
  /** The periods offered, in order. Default: all five, with Custom. */
  keys?: readonly RangeKey[];
}

/**
 * The period choice of Summaries (board Summaries): the shared segmented row, scrolling sideways
 * when it is too narrow.
 */
export function PeriodControl({ value, label, onChange, keys = RANGE_KEYS }: PeriodControlProps) {
  return (
    <Segments
      label={label}
      options={keys}
      value={value === null ? [] : value}
      name={(k) => t.summary.ranges[k]}
      scroll
      className="period-control"
      onChange={onChange}
    />
  );
}
