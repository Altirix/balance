import { lazy, Suspense, useState, type ReactNode } from 'react';
import type { ProjectionState } from '@balance/core';
import { MAX_TITLE_LENGTH, stripForbiddenChars } from '@balance/schema';
import { t } from '../../i18n';
import { formatShortDate } from '../../group/format';
import { Card, Rows } from '../Card';
import { FieldProblems, FieldRow, problemsOf } from '../FieldRow';
import { FIELD_IDS } from './field-ids';
import '../../styles/details-card.css';

const FormDateSheet = lazy(() => import('./FormDateSheet'));

interface DetailsCardProps {
  title: string;
  /** The expense date; a recurring bill has its dates in the Repeats card and no Date row. */
  date?: string;
  errors: { title: string | null; date?: string | null };
  /** The Description placeholder: "For example: Groceries" by default. */
  titleHint?: string;
  today: string;
  state: ProjectionState;
  /** The Category row (`CategoryRow`). */
  category: ReactNode;
  onTitle: (title: string) => void;
  onDate?: (date: string) => void;
}

/**
 * The Details card of Add expense (board AddExpense, Details card B3): Description typed in place,
 * Date opening the date sheet, and one Category row ("icon Parent › Sub ›") opening the category
 * sheet. An expense has one category.
 */
export function DetailsCard(props: DetailsCardProps) {
  const { errors, date, onDate } = props;
  return (
    <>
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
              later
              sub={date > props.today ? t.expenses.form.countsThen : undefined}
              onDate={onDate}
            />
          )}
          {props.category}
        </Rows>
      </Card>
      <FieldProblems
        problems={problemsOf([
          { id: FIELD_IDS.title, value: props.title, error: errors.title },
          { id: FIELD_IDS.date, error: errors.date },
        ])}
      />
    </>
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
  /** `decimal` for a number row (a rate). */
  inputMode?: 'decimal';
  /** A money row (an item's Each and Discount): it takes a sum in this currency. */
  currency?: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
}

/**
 * A Details row typed in place (Description, a preset's Name): the shared FieldRow. Its card lists
 * a typed value's error under it (`problemsOf`, FieldProblems); an empty one asks in place.
 */
export function TextRow(props: TextRowProps) {
  return (
    <FieldRow
      id={props.id}
      label={props.label}
      value={props.value}
      maxLength={props.maxLength}
      autoComplete="off"
      placeholder={props.placeholder}
      inputMode={props.inputMode}
      error={props.error}
      ask={props.ask}
      onChange={(e) => props.onChange(stripForbiddenChars(e.target.value, false))}
      sum={
        props.currency === undefined
          ? undefined
          : { currency: props.currency, onText: props.onChange }
      }
      onBlur={props.onBlur}
    />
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

/** A date row: the day and ▾, opening the date sheet titled like the row. Its card lists its error. */
export function DateRow(props: DateRowProps) {
  const { id, date, error, today } = props;
  const [open, setOpen] = useState(false);
  return (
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
  );
}
