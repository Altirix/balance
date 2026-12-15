import { lazy, Suspense, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ProjectionState } from '@balance/core';
import { MAX_TITLE_LENGTH } from '@balance/schema';
import { t } from '../../i18n';
import { formatShortDate } from '../../group/format';
import { CategoryTile } from '../../components/CategoryTile';
import { pathLabel, useCategoryGroups } from '../../components/category-groups';
import { LazyCategorySheet } from '../../components/lazy-category-sheet';
import { ChevronRightIcon } from '../../components/icons';
import { Card, Rows } from '../../components/Card';
import { categoryVisual } from '../../features/categories/visual';
import { FIELD_IDS } from './expense-form-model';
import '../../styles/details-card.css';

/** How many categories the sheet offers as Suggested chips. */
const SUGGESTED = 3;

const FormDateSheet = lazy(() => import('./FormDateSheet'));

interface DetailsCardProps {
  title: string;
  date: string;
  categoryId: string;
  errors: { title: string | null; date: string | null };
  today: string;
  state: ProjectionState;
  /** Categories of the group's latest expenses, first in the sheet. */
  recent: readonly string[];
  /** True when the app chose the category from the description (D41). */
  suggested: boolean;
  onTitle: (title: string) => void;
  onDate: (date: string) => void;
  onCategory: (categoryId: string) => void;
  /** "Create …" in the category sheet: the New category page with the search text as its name. */
  onCreate: (name: string) => void;
}

/**
 * The Details card of Add expense (board AddExpense, Details card B3): Description typed in place,
 * Date opening the date sheet, and one Category row ("icon Parent › Sub ›") opening the category
 * sheet. An expense has one category.
 */
export function DetailsCard(props: DetailsCardProps) {
  const { errors } = props;
  return (
    <Card id="details-card-title" title={t.expenses.form.details}>
      <Rows>
        <li className="split-line details-card__row">
          <label className="split-line__name" htmlFor={FIELD_IDS.title}>
            {t.common.description}
          </label>
          <input
            id={FIELD_IDS.title}
            className="details-card__input"
            value={props.title}
            maxLength={MAX_TITLE_LENGTH}
            autoComplete="off"
            placeholder={t.expenses.form.descriptionHint}
            aria-invalid={errors.title ? true : undefined}
            aria-describedby={errors.title ? `${FIELD_IDS.title}-error` : undefined}
            onChange={(e) => props.onTitle(e.target.value)}
          />
        </li>
        <RowError id={FIELD_IDS.title} error={errors.title} />
        <DateRow
          id={FIELD_IDS.date}
          date={props.date}
          error={errors.date}
          today={props.today}
          state={props.state}
          onDate={props.onDate}
        />
        <RowError id={FIELD_IDS.date} error={errors.date} />
        <CategoryRow {...props} />
      </Rows>
    </Card>
  );
}

export function RowError({ id, error }: { id: string; error: string | null }) {
  if (!error) return null;
  return (
    <li id={`${id}-error`} className="field__error details-card__error">
      {error}
    </li>
  );
}

interface DateRowProps {
  id: string;
  date: string;
  error: string | null;
  today: string;
  state: ProjectionState;
  onDate: (date: string) => void;
}

/** A Date row: "14 Dec ▾" in mono, opening the date sheet (future days greyed). */
export function DateRow({ id, date, error, today, state, onDate }: DateRowProps) {
  const [open, setOpen] = useState(false);
  return (
    <li className="split-line details-card__row">
      <label className="split-line__name" htmlFor={id}>
        {t.common.date}
      </label>
      <button
        id={id}
        type="button"
        className="details-card__value details-card__date"
        aria-haspopup="dialog"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onClick={() => setOpen(true)}
      >
        {date === '' ? '' : formatShortDate(date, today)}
        <span aria-hidden="true"> ▾</span>
      </button>
      {open ? (
        <Suspense fallback={null}>
          <FormDateSheet
            value={date}
            today={today}
            state={state}
            onUse={onDate}
            onClose={() => setOpen(false)}
          />
        </Suspense>
      ) : null}
    </li>
  );
}

function CategoryRow({
  categoryId,
  state,
  recent,
  suggested,
  onCategory,
  onCreate,
}: DetailsCardProps) {
  const legend = t.common.category;
  const [initial] = useState(categoryId);
  const groups = useCategoryGroups(state, initial);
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
  const markId = 'expense-category-mark';
  return (
    <li className="split-line details-card__row">
      <button
        ref={buttonRef}
        id="expense-category"
        type="button"
        className="details-card__category"
        aria-label={t.categories.picker.trigger(legend, shown)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-describedby={suggested ? markId : undefined}
        onClick={() => setOpen(true)}
      >
        <span className="split-line__name">{legend}</span>
        {suggested ? (
          <span id={markId} className="badge">
            {t.common.suggested}
          </span>
        ) : null}
        <span className="details-card__value">
          {shown === '' ? null : (
            <CategoryTile visual={categoryVisual(state, categoryId)} size="chip" />
          )}
          <span className="details-card__path">{shown}</span>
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
                onCreate={(name) => {
                  setOpen(false);
                  onCreate(name);
                }}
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
