import '../styles/progress-bar.css';

interface ProgressBarProps {
  /** The bar's accessible name ("Reading the receipt", "Restore progress"). */
  label: string;
  /** How far along, out of `max`. Leave out while the length is not known yet: the bar sweeps. */
  value?: number;
  max?: number;
  /** The count in words under the bar ("Sending the photos: 121 of 131."), read out as it moves. */
  status?: string;
  /** `thin`: a slim line beside text (the reader download). */
  size?: 'thin';
  className?: string;
}

/**
 * The one progress bar of the app: a native progress element drawn with the track and primary
 * tokens, so every screen that sends or reads in steps shows the same bar.
 */
export function ProgressBar({
  label,
  value,
  max = 100,
  status,
  size,
  className,
}: ProgressBarProps) {
  const name = className === undefined ? 'progress-bar' : `progress-bar ${className}`;
  const top = Math.max(max, 1);
  const bar =
    value === undefined ? (
      <progress className={name} data-size={size} aria-label={label} />
    ) : (
      <progress
        className={name}
        data-size={size}
        aria-label={label}
        max={top}
        value={Math.min(Math.max(value, 0), top)}
      />
    );
  if (status === undefined) return bar;
  return (
    <div className="progress">
      {bar}
      <p role="status" className="progress__status">
        {status}
      </p>
    </div>
  );
}
