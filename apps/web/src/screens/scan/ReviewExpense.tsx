import type { ReactNode } from 'react';
import { MAX_TITLE_LENGTH, MAX_YEAR, MIN_YEAR } from '@balance/schema';
import { CategoryPicker } from '../../components/CategoryPicker';
import type { CategoryHistory } from '@balance/core';
import { followDescription, isSuggestedCategory } from '../../features/categories/suggest';
import type { MemberOption } from '../../features/expenses/members';
import type { PaidBy } from '../../features/expenses/payers-draft';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import type { ReviewEvaluation, ReviewState } from '../../features/scan/review';
import { t } from '../../i18n';
import { titleMessage } from '../expenses/messages';
import { PaidByField } from '../expenses/PaidByField';

/*
 * The expense part of the review (`ReviewView`): description, date, who paid and the category.
 */

const r = t.scan.review;
const MIN_DATE = `${MIN_YEAR}-01-01`;
const MAX_DATE = `${MAX_YEAR}-12-31`;

interface ExpenseSectionProps {
  ctx: ExpenseScreenContext;
  state: ReviewState;
  evaluation: ReviewEvaluation;
  /** True once the person tried to save: field errors show from then on. */
  attempted: boolean;
  ids: { title: string; date: string; payer: string };
  groupMemberIds: readonly string[];
  members: MemberOption[];
  categoryHistory: CategoryHistory;
  onChange: (update: (previous: ReviewState) => ReviewState) => void;
  set: (change: Partial<ReviewState>) => void;
  /** The photo choices, or the reason there are none. */
  children: ReactNode;
}

export function ExpenseSection({
  ctx,
  state,
  evaluation,
  attempted,
  ids,
  groupMemberIds,
  members,
  categoryHistory,
  onChange,
  set,
  children,
}: ExpenseSectionProps) {
  const titleError =
    attempted && evaluation.titleError ? titleMessage(evaluation.titleError) : null;
  const dateError = attempted && evaluation.dateError ? t.expenses.form.errors.date : null;
  const payerError = attempted && evaluation.payerError ? t.expenses.form.errors.payer : null;
  return (
    <section className="card scan-card" aria-labelledby="scan-expense-title">
      <h2 id="scan-expense-title" className="card__title">
        {r.sectionExpense}
      </h2>
      <div className="field">
        <label className="field__label" htmlFor={ids.title}>
          {r.description}
        </label>
        <input
          id={ids.title}
          className="input"
          value={state.title}
          maxLength={MAX_TITLE_LENGTH}
          autoComplete="off"
          onChange={(e) => {
            const title = e.target.value;
            // A new description picks the category, until one is chosen by hand (D41).
            onChange((s) => followDescription({ ...s, title }, categoryHistory));
          }}
          aria-invalid={titleError ? true : undefined}
          aria-describedby={`${ids.title}-hint${titleError ? ` ${ids.title}-error` : ''}`}
        />
        <p id={`${ids.title}-hint`} className="field__hint">
          {r.titleHint}
        </p>
        {titleError ? (
          <p id={`${ids.title}-error`} className="field__error">
            {titleError}
          </p>
        ) : null}
      </div>
      <div className="field">
        <label className="field__label" htmlFor={ids.date}>
          {r.date}
        </label>
        <input
          id={ids.date}
          className="input"
          type="date"
          min={MIN_DATE}
          max={MAX_DATE}
          value={state.date}
          onChange={(e) => set({ date: e.target.value })}
          aria-invalid={dateError ? true : undefined}
        />
        {dateError ? <p className="field__error">{dateError}</p> : null}
      </div>
      <PaidByField
        value={{ payerId: state.payerId, payers: state.payers }}
        evaluation={evaluation.payers}
        total={evaluation.computed}
        currency={state.currency}
        groupMemberIds={groupMemberIds}
        members={members}
        addable={members}
        pickerId={ids.payer}
        error={payerError}
        onChange={(next: PaidBy) => set({ payerId: next.payerId, payers: next.payers })}
      />
      <CategoryPicker
        legend={r.category}
        name="scan-category"
        state={ctx.state}
        value={state.categoryId}
        suggested={isSuggestedCategory(state)}
        onChange={(categoryId) => set({ categoryId, categoryTouched: true })}
      />
      {children}
    </section>
  );
}
