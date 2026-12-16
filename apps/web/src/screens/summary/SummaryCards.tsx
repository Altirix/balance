import type { ReactNode } from 'react';
import type { summarize, SummaryRange } from '@balance/core';
import type { useGroupState } from '../../features/expenses/state';
import { shapeOf, type BudgetScope, type SummaryView } from '../../features/summary';
import { categoryRows, groupBudgetRow, monthBars } from '../../features/summary/view';
import { t } from '../../i18n';
import { CategoryBars } from './CategoryBars';
import { DayExpenses } from './DayExpenses';
import { DayHeat } from './DayHeat';
import { MemberRows } from './MemberRows';
import { MonthBars } from './MonthBars';
import { WeekBars } from './WeekBars';

type GroupState = NonNullable<ReturnType<typeof useGroupState>>;

interface Props {
  result: ReturnType<typeof summarize>;
  state: GroupState;
  memberId: string;
  view: SummaryView;
  range: SummaryRange;
  today: string;
  /** The budgets that apply to the view, null for none. */
  budgetScope: BudgetScope | null;
  onOpen: (view: SummaryView) => void;
}

/**
 * The white cards of a view: By month (months), By day (a grid for a month, bars for a week) or
 * the day's Expenses, then By category (not for a day) and By member.
 */
export function SummaryCards({
  result,
  state,
  memberId,
  view,
  range,
  today,
  budgetScope,
  onOpen,
}: Props) {
  const s = t.summary;
  const shape = shapeOf(view);
  const whole = shape === 'months';
  const openDay = (date: string) => onOpen({ kind: 'day', date });
  const scope = shape === 'week' ? null : budgetScope;
  return (
    <>
      <FirstCard {...{ result, state, memberId, view, range, today, onOpen, openDay }} />
      {shape === 'day' ? null : (
        <Card id="summary-category" title={s.byCategory}>
          <CategoryBars
            rows={categoryRows(state, result, scope, whole)}
            group={groupBudgetRow(state, result, scope, whole)}
          />
        </Card>
      )}
      <Card id="summary-member" title={s.byMember}>
        <MemberRows rows={result.byMember} currency={result.currency} />
      </Card>
    </>
  );
}

function FirstCard({
  result,
  state,
  memberId,
  view,
  range,
  today,
  onOpen,
  openDay,
}: Omit<Props, 'budgetScope'> & { openDay: (date: string) => void }) {
  const s = t.summary;
  switch (shapeOf(view)) {
    case 'months':
      return (
        <Card id="summary-month" title={s.byMonth}>
          <MonthBars
            model={monthBars(result.byMonth, range, today, result.currency)}
            onOpen={(month) => onOpen({ kind: 'month', month })}
          />
        </Card>
      );
    case 'week':
      return (
        <Card id="summary-day" title={s.byDay}>
          <WeekBars
            byDay={result.byDay}
            range={range}
            currency={result.currency}
            onOpen={openDay}
          />
        </Card>
      );
    case 'day':
      return view.kind === 'day' ? (
        <Card id="summary-expenses" title={t.common.expenses}>
          <DayExpenses state={state} memberId={memberId} date={view.date} today={today} />
        </Card>
      ) : null;
    default:
      return (
        <Card id="summary-day" title={s.byDay}>
          <DayHeat
            byDay={result.byDay}
            range={range}
            currency={result.currency}
            today={today}
            onOpenDay={openDay}
            onOpenWeek={(from, to) => onOpen({ kind: 'week', from, to })}
          />
        </Card>
      );
  }
}

/** A white card with its title in the accent mono (board Summaries). */
function Card({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="summary-card">
      <h2 id={id} className="summary-card__title">
        {title}
      </h2>
      {children}
    </section>
  );
}
