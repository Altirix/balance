import { useId } from 'react';
import type { CategoryOption } from '../features/categories/view';
import { t } from '../i18n';
import '../styles/expenses.css';
import '../styles/split.css';
import '../styles/subcategory.css';

interface SubcategoryRowProps {
  /** Field name of the category picker. The radios of this row share it, with a suffix. */
  name: string;
  /** The chosen top-level category. */
  parent: CategoryOption;
  /** Its sub-categories, as `subcategoryOptions` gives them. Not empty. */
  options: readonly CategoryOption[];
  /** Stored `category_id` that is chosen now: the parent itself, or one of `options`. */
  value: string;
  onChange: (categoryId: string) => void;
}

/**
 * Second row of the category picker (D37): the sub-categories of the chosen top-level category,
 * "None" first, as one row of radio chips that scrolls sideways. "None" files the expense under
 * the top-level category itself. One choice only: an expense has one category.
 */
export function SubcategoryRow({ name, parent, options, value, onChange }: SubcategoryRowProps) {
  const p = t.categories.picker;
  const labelId = useId();
  const field = `${name}-sub`;
  const choices = [{ id: parent.id, icon: '', label: p.subNone, archived: false }, ...options];
  return (
    <div className="cat-sub" role="radiogroup" aria-labelledby={labelId} data-field={field}>
      <span id={labelId} className="sr-only">
        {p.sub(parent.label)}
      </span>
      <div className="chip-strip">
        {choices.map((c) => (
          <label key={c.id} className="chip">
            <input
              type="radio"
              className="chip__input"
              name={field}
              value={c.id}
              checked={value === c.id}
              onChange={() => onChange(c.id)}
            />
            <span className="chip__label chip__name">
              {c.icon === '' ? '' : <span aria-hidden="true">{c.icon} </span>}
              {c.archived ? t.categories.archivedOption(c.label) : c.label}
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}
