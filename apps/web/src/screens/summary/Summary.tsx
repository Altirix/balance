import { useMemo, useState, type ReactNode } from 'react';
import { summarize, type Summary as SummaryResult, type SummaryRange } from '@balance/core';
import { useGroupState } from '../../features/expenses/state';
import { formatAmount } from '../../features/currency/format';
import { todayOf } from '../../group/events';
import {
  budgetScopeOf,
  categoryRows,
  defaultCustom,
  groupBudgetRow,
  headerOf,
  monthBars,
  rangeOfView,
  shapeOf,
  spanLine,
  type PresetKey,
  type RangeKey,
  type SummaryView,
} from '../../features/summary';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { ScreenBar } from '../../components/HeaderSlot';
import { PeriodControl } from '../../components/PeriodControl';
import { CategoryBars } from './CategoryBars';
import { CustomRange } from './CustomRange';
import { DayExpenses } from './DayExpenses';
import { DayHeat } from './DayHeat';
import { MemberRows } from './MemberRows';
import { MonthBars } from './MonthBars';
import { SummaryCrumbs } from './SummaryCrumbs';
import { WeekBars } from './WeekBars';
import '../../styles/summary.css';

/** The periods the Summary offers (gap 82): other months, weeks and days are opened from them. */
const SUMMARY_KEYS: readonly RangeKey[] = ['thisMonth', 'thisYear', 'all', 'custom'];

const START: SummaryView = { kind: 'preset', key: 'thisMonth' };

/**
 * Summary tab (F15, D23; boards Summaries, SummaryYearCompact, SummaryMonthOpened,
 * SummaryWeekOpened, SummaryDayOpened, SummaryCustom): the group and the period in the header,
 * the period control, the total spent together, then white cards. A month, week or day opens from
 * the cards and stacks on the period; a breadcrumb then replaces the period control (gap 98).
 * Computed on the device.
 */
export function Summary() {
  const session = useGroupSession();
  const groupId = session.status === 'ready' ? session.group.group_id : undefined;
  const state = useGroupState(groupId);
  const s = t.summary;
  const [trail, setTrail] = useState<readonly SummaryView[]>([START]);
  const base = trail[0] ?? START;
  const view = trail[trail.length - 1] ?? START;
  const opened = trail.length > 1;
  const today = state ? todayOf(state) : '';

  const range = useMemo(() => rangeOfView(view, today), [view, today]);
  const result = useMemo(() => (state ? summarize(state, range) : null), [state, range]);
  const pick = (key: RangeKey) =>
    setTrail([key === 'custom' ? defaultCustom(today) : { kind: 'preset', key: key as PresetKey }]);
  const open = (next: SummaryView) => setTrail([...trail, next]);

  const preset = view.kind === 'preset' ? view.key : null;

  return (
    <section aria-labelledby="screen-title" className="summary">
      <ScreenBar>
        <p className="app-brand">
          <span className="group-dot" aria-hidden="true" />
          <span className="app-brand__name">{state?.group?.data.name}</span>
        </p>
        <p className="summary__period">{headerOf(view, today)}</p>
      </ScreenBar>
      <h1 id="screen-title" className="sr-only">
        {t.screens.summaries.title}
      </h1>
      {opened ? (
        <SummaryCrumbs
          trail={trail}
          today={today}
          onStep={(index) => setTrail(trail.slice(0, index + 1))}
          onClose={() => setTrail([base])}
        />
      ) : (
        <PeriodControl
          value={base.kind === 'custom' ? 'custom' : preset}
          label={s.rangeLabel}
          onChange={pick}
          keys={SUMMARY_KEYS}
        />
      )}
      {base.kind === 'custom' && !opened ? (
        <CustomRange view={base} onChange={(next) => setTrail([next])} />
      ) : null}

      {!state ? (
        <p role="status" className="field__hint">
          {s.loading}
        </p>
      ) : null}

      {/* Nothing in the range: offer this year (from this month) or everything. */}
      {result?.count === 0 ? (
        <div className="empty-state">
          <p className="empty-state__title">{s.emptyTitle}</p>
          {preset === 'all' ? null : (
            <button
              type="button"
              className="button"
              onClick={() => pick(preset === 'thisMonth' ? 'thisYear' : 'all')}
            >
              {preset === 'thisMonth' ? s.emptyThisYear : s.emptyAll}
            </button>
          )}
        </div>
      ) : null}

      {state && result && result.count > 0 ? (
        <Report
          {...{ state, result, view, range, today, open }}
          memberId={session.status === 'ready' ? session.memberId : ''}
        />
      ) : null}
    </section>
  );
}

interface ReportProps {
  state: NonNullable<ReturnType<typeof useGroupState>>;
  result: SummaryResult;
  view: SummaryView;
  range: SummaryRange;
  today: string;
  memberId: string;
  open: (view: SummaryView) => void;
}

/** The total and the white cards of a view with spending. */
function Report({ state, result, view, range, today, memberId, open }: ReportProps) {
  const s = t.summary;
  const shape = shapeOf(view);
  const whole = shape === 'months';
  const scope = shape === 'week' ? null : budgetScopeOf(view, today);
  const span = spanLine(result, shape, range, view.kind === 'week' || view.kind === 'custom');
  const mixed = Object.values(state.expenses).some(
    (x) => !x.deleted && x.data.currency !== result.currency,
  );
  return (
    <>
      {/* "Spent together", the total, and "23 expenses over 9 days, €72 a day". */}
      <div className="summary__hero">
        <p className="summary__eyebrow">{s.spentTogether}</p>
        <p className="summary__total">{formatAmount(result.total, result.currency)}</p>
        <p className="summary__span">
          {span.text}
          {span.perDay === null ? null : (
            <>
              {', '}
              <em className="summary__per-day">{span.perDay}</em> {s.aDay}
            </>
          )}
        </p>
        {mixed ? <p className="summary__span">{t.currency.summaryNote(result.currency)}</p> : null}
      </div>

      {/* By month (months), By day (a grid for a month, bars for a week) or the day's Expenses. */}
      {shape === 'months' ? (
        <Card id="summary-month" title={s.byMonth}>
          <MonthBars
            model={monthBars(result.byMonth, range, today, result.currency)}
            onOpen={(month) => open({ kind: 'month', month })}
          />
        </Card>
      ) : view.kind === 'day' ? (
        <Card id="summary-expenses" title={t.common.expenses}>
          <DayExpenses state={state} memberId={memberId} date={view.date} today={today} />
        </Card>
      ) : (
        <Card id="summary-day" title={s.byDay}>
          {shape === 'week' ? (
            <WeekBars
              byDay={result.byDay}
              range={range}
              currency={result.currency}
              onOpen={(date) => open({ kind: 'day', date })}
            />
          ) : (
            <DayHeat
              byDay={result.byDay}
              range={range}
              currency={result.currency}
              today={today}
              onOpenDay={(date) => open({ kind: 'day', date })}
              onOpenWeek={(from, to) => open({ kind: 'week', from, to })}
            />
          )}
        </Card>
      )}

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
