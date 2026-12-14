import { Suspense, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ProjectionState } from '@balance/core';
import { t } from '../i18n';
import { CategoryGlyph } from './CategoryTile';
import { categoryVisual } from '../features/categories/visual';
import { pathLabel, useCategoryGroups } from './category-groups';
import { LazyCategorySheet } from './lazy-category-sheet';
import '../styles/category-picker.css';

interface CategoryPickerProps {
  /** Label of the field ("Category"). */
  legend: string;
  /** Field name, unique on the page. It names the field's elements for tests and autofill. */
  name: string;
  state: Pick<ProjectionState, 'categories'>;
  /** Stored `category_id` that is chosen now. */
  value: string;
  /** True when the app chose `value` from the description (D41): a small mark shows by the label. */
  suggested?: boolean;
  /** Called on every pick in the sheet, also of the category chosen now, so a form can tell that
   * the person chose it. Closing the sheet without a pick does not call it. */
  onChange: (categoryId: string) => void;
}

/**
 * Category field (F15-A1, F15-A2, D37): one line with the label and the chosen category, "Utilities
 * › Electricity" for a sub-category. It opens a sheet with every category in one list, each
 * sub-category under its parent, and a search at the top. One tap picks and closes the sheet. An
 * expense has one category, a top-level one or a sub-category, never several. An archived custom
 * category shows only when the form opened with it, marked as archived.
 */
export function CategoryPicker({
  legend,
  name,
  state,
  value,
  suggested = false,
  onChange,
}: CategoryPickerProps) {
  const p = t.categories.picker;
  // An archived category stays a choice for the record that had it when the form opened.
  const [initial] = useState(value);
  const groups = useCategoryGroups(state, initial);
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const labelId = useId();
  const markId = `${labelId}-mark`;

  const shown = pathLabel(groups, value);
  const chosen = shown === '' ? undefined : value;

  return (
    <div className="field cat-field" data-field={name}>
      <span id={labelId} className="field__label">
        {legend}
        {suggested ? (
          <span id={markId} className="badge cat-field__mark">
            {t.common.suggested}
          </span>
        ) : null}
      </span>
      <button
        ref={triggerRef}
        id={name}
        type="button"
        className="input cat-field__button"
        aria-label={p.trigger(legend, shown)}
        aria-describedby={suggested ? markId : undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <span className="cat-field__icon" aria-hidden="true">
          {chosen === undefined ? null : <CategoryGlyph visual={categoryVisual(state, chosen)} />}
        </span>
        <span className="cat-field__name">{shown}</span>
        <span className="cat-field__chevron" aria-hidden="true">
          {'▾'}
        </span>
      </button>
      {open
        ? createPortal(
            <Suspense fallback={null}>
              <LazyCategorySheet
                legend={legend}
                groups={groups}
                value={value}
                state={state}
                returnRef={triggerRef}
                onClose={() => setOpen(false)}
                onPick={(id) => {
                  setOpen(false);
                  onChange(id);
                }}
              />
            </Suspense>,
            document.body,
          )
        : null}
    </div>
  );
}
