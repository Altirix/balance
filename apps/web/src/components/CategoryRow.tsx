import { Suspense, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ProjectionState } from '@balance/core';
import { t } from '../i18n';
import { categoryVisual } from './category-visual';
import { CategoryTile } from './CategoryTile';
import { pathLabel, type CategoryGroup } from './category-groups';
import { ChevronRightIcon } from './icons';
import { LazyCategorySheet } from './lazy-category-sheet';
import '../styles/details-card.css';

/** How many categories the sheet offers as Suggested chips. */
const SUGGESTED = 3;

interface CategoryRowProps {
  id: string;
  /** The row's label: "Category", or "Use for" on a bank account. */
  legend: string;
  /** The chosen category, or '' for none. */
  categoryId: string;
  state: Pick<ProjectionState, 'categories'>;
  /** The choices offered (`useCategoryGroups`). */
  groups: readonly CategoryGroup[];
  /** Categories of the group's latest expenses, first in the sheet. */
  recent?: readonly string[];
  /** True when the app chose the category (D41): a Suggested mark shows. */
  suggested?: boolean;
  /** The value shown while no category is chosen. */
  empty?: string;
  onCategory: (categoryId: string) => void;
  /** "Create …" in the category sheet. */
  onCreate?: (name: string) => void;
}

/**
 * A card row that picks one category (Details card B3): the label, the chosen category as
 * "icon Parent › Sub", and a › that opens the category sheet.
 */
export function CategoryRow({
  id,
  legend,
  categoryId,
  state,
  groups,
  recent = [],
  suggested = false,
  empty,
  onCategory,
  onCreate,
}: CategoryRowProps) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const shown = pathLabel(groups, categoryId);
  // The sheet's Suggested chips: the chosen one, then recent ones padded with the first top-level
  // categories.
  const pool = [...recent, ...groups.map((g) => g.top.id)].filter(
    (id, at, all) => all.indexOf(id) === at && pathLabel(groups, id) !== '',
  );
  const first = pool.slice(0, SUGGESTED);
  const suggestedIds =
    first.includes(categoryId) || shown === '' ? first : [categoryId, ...first.slice(0, -1)];
  const markId = `${id}-mark`;
  return (
    <li className="split-line details-card__row">
      <button
        ref={buttonRef}
        id={id}
        type="button"
        className="details-card__category"
        aria-label={t.categories.picker.trigger(legend, shown)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-describedby={suggested ? markId : undefined}
        onClick={() => setOpen(true)}
      >
        <span className="split-line__who details-card__legend">
          <span>{legend}</span>
          {suggested ? (
            <span id={markId} className="split-line__sub">
              {t.common.suggested}
            </span>
          ) : null}
        </span>
        <span className="details-card__value">
          {shown === '' ? null : (
            <CategoryTile visual={categoryVisual(state, categoryId)} size="chip" />
          )}
          <span className="details-card__path">{shown === '' ? empty : shown}</span>
        </span>
        <ChevronRightIcon className="icon details-card__chevron" />
      </button>
      {open
        ? createPortal(
            <Suspense fallback={null}>
              <LazyCategorySheet
                legend={legend}
                groups={groups}
                value={categoryId}
                state={state}
                returnRef={buttonRef}
                suggested={suggestedIds}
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
                  onCategory(id);
                }}
              />
            </Suspense>,
            document.body,
          )
        : null}
    </li>
  );
}
