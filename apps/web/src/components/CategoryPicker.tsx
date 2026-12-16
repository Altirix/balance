import { useMemo, useState } from 'react';
import type { ProjectionState } from '@balance/core';
import { categoryOptions } from '../features/categories/view';
import { t } from '../i18n';

interface CategoryPickerProps {
  /** Legend of the field set. */
  legend: string;
  /** Radio group name, unique on the page. */
  name: string;
  state: Pick<ProjectionState, 'categories'>;
  /** Stored `category_id` that is chosen now. */
  value: string;
  onChange: (categoryId: string) => void;
}

/**
 * Category chips (F15-A1, F15-A2): the default list, then the custom categories of the group.
 * An archived custom category shows only when the form opened with it, marked as archived.
 */
export function CategoryPicker({ legend, name, state, value, onChange }: CategoryPickerProps) {
  // An archived category stays a choice for the record that had it when the form opened.
  const [initial] = useState(value);
  const options = useMemo(() => categoryOptions(state, initial), [state, initial]);
  return (
    <fieldset className="fieldset">
      <legend className="fieldset__legend">{legend}</legend>
      <div className="chip-row">
        {options.map((c) => (
          <label key={c.id} className="chip chip--choice">
            <input
              type="radio"
              className="chip__input"
              name={name}
              value={c.id}
              checked={value === c.id}
              onChange={() => onChange(c.id)}
            />
            <span className="chip__label">
              <span aria-hidden="true">{c.icon}</span>{' '}
              {c.archived ? t.categories.archivedOption(c.label) : c.label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
