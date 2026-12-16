import { lazy, Suspense, useState } from 'react';
import type { ProjectionState } from '@balance/core';
import { MAX_TITLE_LENGTH } from '@balance/schema';
import { t } from '../../i18n';
import { formatShortDate } from '../../group/format';
import { CategoryRow } from '../../components/CategoryRow';
import { Card, Rows } from '../../components/Card';
import { categoryVisual } from '../../features/categories/visual';
import { classes, fieldAsk } from '../../components/field-ask';
import { FIELD_IDS } from './expense-form-model';
import '../../styles/details-card.css';

const FormDateSheet = lazy(() => import('./FormDateSheet'));

interface DetailsCardProps {
  title: string;
  /** The expense date; a recurring bill has its dates in the Repeats card and no Date row. */
  date?: string;
  categoryId: string;
  errors: { title: string | null; date?: string | null };
  /** The Description placeholder: "For example: Groceries" by default. */
  titleHint?: string;
  today: string;
  state: ProjectionState;
  /** Categories of the group's latest expenses, first in the sheet. */
  recent: readonly string[];
  /** True when the app chose the category from the description (D41). */
  suggested: boolean;
  onTitle: (title: string) => void;
  onDate?: (date: string) => void;
  onCategory: (categoryId: string) => void;
  /** "Create …" in the category sheet: the New category page with the search text as its name. */
  onCreate?: (name: string) => void;
}

/**
 * The Details card of Add expense (board AddExpense, Details card B3): Description typed in place,
 * Date opening the date sheet, and one Category row ("icon Parent › Sub ›") opening the category
 * sheet. An expense has one category.
 */
export function DetailsCard(props: DetailsCardProps) {
  const { errors, date, onDate } = props;
  return (
    <Card id="details-card-title" title={t.expenses.form.details}>
      <Rows>
        <TextRow
          id={FIELD_IDS.title}
          label={t.common.description}
          value={props.title}
          maxLength={MAX_TITLE_LENGTH}
          placeholder={props.titleHint ?? t.expenses.form.descriptionHint}
          ask={t.common.ask.description}
          error={errors.title}
          onChange={props.onTitle}
        />
        {date === undefined || onDate === undefined ? null : (
          <DateRow
            id={FIELD_IDS.date}
            label={t.common.date}
            date={date}
            error={errors.date ?? null}
            today={props.today}
            state={props.state}
            onDate={onDate}
          />
        )}
        <CategoryRow
          id="expense-category"
          legend={t.common.category}
          categoryId={props.categoryId}
          state={props.state}
          recent={props.recent}
          suggested={props.suggested}
          onCategory={props.onCategory}
          onCreate={props.onCreate}
        />
      </Rows>
    </Card>
  );
}

interface TextRowProps {
  id: string;
  label: string;
  value: string;
  maxLength?: number;
  placeholder: string;
  error: string | null;
  /** What an empty field asks when it has an error ("Enter a description"), shown in place. */
  ask?: string;
  /** `decimal` for a money row (an item's Each, Total and Discount). */
  inputMode?: 'decimal';
  onChange: (value: string) => void;
  onBlur?: () => void;
}

/** A Details row typed in place (Description, a preset's Name), and its error line. */
export function TextRow(props: TextRowProps) {
  const { id, error } = props;
  const ask = fieldAsk(props.value, error, props.ask);
  return (
    <>
      <li className="split-line details-card__row">
        <label className={classes('split-line__name', ask.label)} htmlFor={id}>
          {props.label}
        </label>
        <input
          id={id}
          className={classes('details-card__input', ask.input)}
          value={props.value}
          maxLength={props.maxLength}
          autoComplete="off"
          placeholder={ask.placeholder ?? props.placeholder}
          inputMode={props.inputMode}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(e) => props.onChange(e.target.value)}
          onBlur={props.onBlur}
        />
      </li>
      <RowError id={id} error={error} className={ask.error} />
    </>
  );
}

function RowError({
  id,
  error,
  className = 'field__error',
}: {
  id: string;
  error: string | null;
  className?: string;
}) {
  if (!error) return null;
  return (
    <li id={`${id}-error`} className={classes(className, 'details-card__error')}>
      {error}
    </li>
  );
}

interface DateRowProps {
  id: string;
  label: string;
  /** The date, or '' when there is none. */
  date: string;
  error: string | null;
  today: string;
  state: ProjectionState;
  onDate: (date: string) => void;
  /** A short muted line under the label ("Moving out: still active on this day"). */
  sub?: string;
  /** What a row with no date shows ("Never" for a bill's end). */
  emptyText?: string;
  /** Later days open, a first chip that clears the date: see `FormDateSheet`. */
  later?: boolean;
  none?: { label: string; onUse: () => void };
}

/** A date row: the day and ▾, opening the date sheet titled like the row. */
export function DateRow(props: DateRowProps) {
  const { id, date, error, today } = props;
  const [open, setOpen] = useState(false);
  return (
    <>
      <li className="split-line details-card__row">
        <span className="split-line__who">
          <label className="split-line__name" htmlFor={id}>
            {props.label}
          </label>
          {props.sub === undefined ? null : <span className="split-line__sub">{props.sub}</span>}
        </span>
        <button
          id={id}
          type="button"
          className="details-card__value details-card__date"
          aria-haspopup="dialog"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onClick={() => setOpen(true)}
        >
          {date === '' ? (props.emptyText ?? '') : formatShortDate(date, today)}
          <span aria-hidden="true"> ▾</span>
        </button>
        {open ? (
          <Suspense fallback={null}>
            <FormDateSheet
              value={date}
              today={today}
              state={props.state}
              title={props.label}
              later={props.later}
              none={props.none}
              onUse={props.onDate}
              onClose={() => setOpen(false)}
            />
          </Suspense>
        ) : null}
      </li>
      <RowError id={id} error={error} />
    </>
  );
}
