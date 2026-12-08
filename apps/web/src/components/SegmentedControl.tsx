import { useId } from 'react';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

interface Common<T extends string> {
  legend: string;
  /** The legend is read out but not shown, when a visible label above already names the choice. */
  hideLegend?: boolean;
  options: readonly SegmentedOption<T>[];
  disabled?: boolean;
  testId?: string;
}

/** One option of the row is chosen: native radio buttons, so the arrow keys move the choice. */
interface Single<T extends string> extends Common<T> {
  multiple?: false;
  /** Name of the radio group in the form. */
  name: string;
  value: T;
  onChange: (value: T) => void;
}

/**
 * Any options of the row can be on: toggle buttons with `aria-pressed` in a labelled group. The
 * parent decides what a press does, for example that the last option on stays on.
 */
interface Multiple<T extends string> extends Common<T> {
  multiple: true;
  values: readonly T[];
  onToggle: (value: T) => void;
}

/**
 * A short choice of two or three options as one row of joined segments. Each segment is a full
 * touch target; a chosen one is filled, and keyboard focus shows a ring. Single: a radio group.
 * Multiple: a group of toggle buttons.
 */
export function SegmentedControl<T extends string>(props: Single<T> | Multiple<T>) {
  const legendId = useId();
  const { legend, options, disabled = false, testId, hideLegend = false } = props;
  const legendClass = hideLegend ? 'segmented__legend sr-only' : 'segmented__legend';
  if (props.multiple === true) {
    const { values, onToggle } = props;
    return (
      <div className="segmented" role="group" aria-labelledby={legendId} data-testid={testId}>
        <span id={legendId} className={legendClass}>
          {legend}
        </span>
        <div className="segmented__row">
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              className="segmented__option segmented__toggle"
              aria-pressed={values.includes(o.value)}
              disabled={disabled}
              onClick={() => onToggle(o.value)}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
    );
  }
  const { name, value, onChange } = props;
  return (
    <fieldset
      className="segmented"
      role="radiogroup"
      aria-labelledby={legendId}
      disabled={disabled}
      data-testid={testId}
    >
      <legend id={legendId} className={legendClass}>
        {legend}
      </legend>
      <div className="segmented__row">
        {options.map((o) => (
          <label key={o.value} className="segmented__option">
            <input
              type="radio"
              className="segmented__input"
              name={name}
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
            />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
