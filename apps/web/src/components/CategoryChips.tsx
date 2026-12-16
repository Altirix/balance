import { Suspense, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ProjectionState } from '@balance/core';
import { t } from '../i18n';
import { CategoryGlyph } from './CategoryTile';
import { pathLabel, useCategoryGroups } from './category-groups';
import { LazyCategorySheet } from './lazy-category-sheet';
import { categoryVisual } from '../features/categories/visual';
import '../styles/category-picker.css';

/** How many category chips the row shows before "More…". */
export const CHIP_COUNT = 3;

interface CategoryChipsProps {
  /** Label of the field ("Category"). */
  legend: string;
  /** Field name, unique on the page. */
  name: string;
  state: Pick<ProjectionState, 'categories'>;
  /** Stored `category_id` that is chosen now. */
  value: string;
  /** Categories of the group's latest expenses, newest first (`recentCategories`). */
  recent: readonly string[];
  /** True when the app chose `value` from the description (D41). */
  suggested?: boolean;
  /** Called on a chip tap and on every pick in the sheet. */
  onChange: (
    categoryId: string,
  ) => void; /** "Create …" in the sheet: opens the New category page with the search text as its name. */
  onCreate?: (name: string) => void;
}

/**
 * Category field of Add expense (board AddExpense): a row of chips, the chosen category first
 * when it is not one of the recent ones, then the latest categories used, then "More…", which
 * opens the sheet with every category. A sub-category chip reads "Parent › Sub".
 */
export function CategoryChips({
  legend,
  name,
  state,
  value,
  recent,
  suggested = false,
  onChange,
  onCreate,
}: CategoryChipsProps) {
  const p = t.categories.picker;
  const [initial] = useState(value);
  const groups = useCategoryGroups(state, initial);
  const [open, setOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const labelId = useId();
  const markId = `${labelId}-mark`;

  // The lead chip: the category the form showed first, or the last one set from outside the row
  // (a suggestion, the sheet). A tap on a chip does not move it, so the row stays still.
  const [lead, setLead] = useState(value);
  const [tapped, setTapped] = useState<string | null>(null);
  if (value !== lead && value !== tapped) setLead(value);

  // Recent ones a picker still offers, padded with the first top-level categories.
  const pool = [...recent, ...groups.map((g) => g.top.id)].filter(
    (id, at, all) => all.indexOf(id) === at && pathLabel(groups, id) !== '',
  );
  const first = pool.slice(0, CHIP_COUNT);
  const shown =
    first.includes(lead) || pathLabel(groups, lead) === '' ? first : [lead, ...first.slice(0, -1)];

  return (
    <div className="field cat-chips" data-field={name}>
      <span id={labelId} className="field__label">
        {legend}
        {suggested ? (
          <span id={markId} className="badge cat-field__mark">
            {t.common.suggested}
          </span>
        ) : null}
      </span>
      <div className="cat-chips__row" role="radiogroup" aria-labelledby={labelId}>
        {shown.map((id) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={id === value}
            aria-describedby={suggested && id === value ? markId : undefined}
            className="cat-chip"
            onClick={() => {
              setTapped(id);
              onChange(id);
            }}
          >
            <CategoryGlyph visual={categoryVisual(state, id)} />
            <span>{pathLabel(groups, id)}</span>
          </button>
        ))}
        <button
          ref={moreRef}
          id={name}
          type="button"
          className="cat-chip cat-chip--more"
          aria-label={p.moreLabel}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          {t.common.more}
        </button>
      </div>
      {open
        ? createPortal(
            <Suspense fallback={null}>
              <LazyCategorySheet
                legend={legend}
                groups={groups}
                value={value}
                state={state}
                returnRef={moreRef}
                suggested={shown}
                onCreate={
                  onCreate === undefined
                    ? undefined
                    : (name) => {
                        setOpen(false);
                        onCreate(name);
                      }
                }
                onClose={() => setOpen(false)}
                onPick={(id) => {
                  setOpen(false);
                  setLead(id);
                  setTapped(null);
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
