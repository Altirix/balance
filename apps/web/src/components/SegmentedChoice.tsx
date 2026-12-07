import { useId } from 'react';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedChoiceProps<T extends string> {
  legend: string;
  /** Name of the radio group in the form. */
  name: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  testId?: string;
}

/**
 * A short choice of two or three options as one segmented row: native radio buttons, so the arrow
 * keys move the choice and a screen reader hears a radio group with the checked option. Each
 * segment is a full touch target; the chosen one is filled, and keyboard focus shows a ring.
 */
export function SegmentedChoice<T extends string>({
  legend,
  name,
  options,
  value,
  onChange,
  disabled = false,
  testId,
}: SegmentedChoiceProps<T>) {
  const legendId = useId();
  return (
    <fieldset
      className="segmented"
      role="radiogroup"
      aria-labelledby={legendId}
      disabled={disabled}
      data-testid={testId}
    >
      <legend id={legendId} className="segmented__legend">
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
