import '../styles/split-card.css';

/* Kept out of Card.tsx so its screens (scan, summary periods, item charges) load it lazily,
   not the start page. */

interface SegmentsProps<T extends string> {
  label: string;
  options: readonly T[];
  /** The chosen option, or every option that is on when several can be. */
  value: T | readonly T[];
  name: (option: T) => string;
  disabled?: (option: T) => boolean;
  /** Lets a long row (five periods) scroll sideways instead of squeezing. */
  scroll?: boolean;
  /**
   * `pills`: separate outlined pills, the chosen one dark (board Activity: All / Mine / Edits),
   * for a filter over a list rather than a choice in a form. `large`: taller segments in the
   * body's sans type, the chosen one bold (the Date sheet's Day / Range / Before / After).
   */
  look?: 'pills' | 'large';
  /** A class for where the screen places the row, such as `period-control`. */
  className?: string;
  onChange: (option: T) => void;
}

/**
 * A choice as the same segmented row as Tabs, for a choice that shows no panel of its own
 * (All items / Some items, the summary period, the scan readers). Pressed buttons in a group.
 */
export function Segments<T extends string>(props: SegmentsProps<T>) {
  const on = (option: T) =>
    typeof props.value === 'string' ? props.value === option : props.value.includes(option);
  return (
    <div
      role="group"
      aria-label={props.label}
      className={[
        props.look === 'pills' ? 'segments--pills' : 'split-card__methods',
        props.look === 'large' ? 'segments--large' : '',
        props.scroll === true ? 'segments--scroll' : '',
        props.className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {props.options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={on(option)}
          disabled={props.disabled?.(option) === true}
          onClick={() => props.onChange(option)}
        >
          {props.name(option)}
        </button>
      ))}
    </div>
  );
}
