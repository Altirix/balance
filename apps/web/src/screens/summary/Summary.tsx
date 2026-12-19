import { useState, type ReactNode } from 'react';
import type { Summary as SummaryResult, SummaryRange } from '@balance/core';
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
  askedView,
  isPresetKey,
  type RangeKey,
  type SummaryView,
  summaryOf,
} from '../../features/summary';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { ScreenBar, Side } from '../../components/HeaderSlot';
import { useLocation } from '../../app/router';
import { useWide } from '../../features/layout/wide';
import { AmountHero, Money } from '../../components/AmountHero';
import { Card } from '../../components/Card';
import { TabBack } from '../../components/TabBack';
import { EmptyState } from '../../components/EmptyState';
import { ChartIcon } from '../../components/icons';
import { PeriodControl } from '../../components/PeriodControl';
import { CategoryBars } from './CategoryBars';
import { CustomRange } from './CustomRange';
import { DayExpenses } from './DayExpenses';
import { DayHeat } from './DayHeat';
import { MemberRows } from './MemberRows';
import { MonthBars } from './MonthBars';
import { SummaryCrumbs } from './SummaryCrumbs';
import { WeekBars } from './WeekBars';
import { swapContent } from '../../app/screen-move';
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
  // Another screen may open a view on top of this month (the By day card on wide Balances).
  const asked = askedView(useLocation().state);
  const [trail, setTrail] = useState<readonly SummaryView[]>(() =>
    asked === undefined ? [START] : [START, asked],
  );
  const base = trail[0] ?? START;
  const view = trail[trail.length - 1] ?? START;
  const opened = trail.length > 1;
  const today = state ? todayOf(state) : '';
  const wide = useWide();

  const range = rangeOfView(view, today);
  const result = state ? summaryOf(state, range) : null;
  // A new period or a drill into a month, week or day fades the summary over (styles/motion.css).
  const show = (next: readonly SummaryView[]) => swapContent(() => setTrail(next));
  const pick = (key: RangeKey) =>
    show([isPresetKey(key) ? { kind: 'preset', key } : defaultCustom(today)]);
  const open = (next: SummaryView) => show([...trail, next]);

  const preset = view.kind === 'preset' ? view.key : null;

  return (
    <section aria-labelledby="screen-title" className="summary">
      <ScreenBar>
        <TabBack />
        <p className="app-brand">
          <span className="app-brand__name">{state?.group?.data.name}</span>
        </p>
        {wide ? <p className="page-header__title">{t.nav.summaries}</p> : null}
        <p className="summary__period">{headerOf(view, today)}</p>
      </ScreenBar>
      <h1 id="screen-title" className="sr-only">
        {t.screens.summaries.title}
      </h1>
      {opened ? (
        <SummaryCrumbs
          trail={trail}
          today={today}
          onStep={(index) => show(trail.slice(0, index + 1))}
          onClose={() => show([base])}
        />
      ) : (
        <PeriodControl
          value={base.kind === 'custom' ? 'custom' : preset}
          label={s.rangeLabel}
          onChange={pick}
          keys={SUMMARY_KEYS}
        />
      )}
      {base.kind === 'custom' && !opened && state ? (
        <CustomRange view={base} today={today} state={state} onChange={(next) => show([next])} />
      ) : null}

      {!state ? (
        <p role="status" className="field__hint">
          {s.loading}
        </p>
      ) : null}

      {/* Nothing in the range: offer this year (from this month) or everything. */}
      {result?.count === 0 ? <NothingInRange preset={preset} onPick={pick} /> : null}

      {state && result && result.count > 0 ? (
        <Report
          {...{ state, result, view, range, today, open }}
          memberId={session.status === 'ready' ? session.memberId : ''}
        />
      ) : null}
    </section>
  );
}

/** Nothing in the range: offer this year (from this month) or everything. */
function NothingInRange({
  preset,
  onPick,
}: {
  preset: RangeKey | null;
  onPick: (key: RangeKey) => void;
}) {
  const s = t.summary;
  return (
    <EmptyState
      icon={<ChartIcon className="icon" />}
      title={s.emptyTitle}
      action={
        preset === 'all' ? undefined : (
          <button
            type="button"
            className="button button--secondary"
            onClick={() => onPick(preset === 'thisMonth' ? 'thisYear' : 'all')}
          >
            {preset === 'thisMonth' ? s.emptyThisYear : s.emptyAll}
          </button>
        )
      }
    />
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
  const wide = useWide();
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
      <AmountHero
        label={s.spentTogether}
        sub={
          <>
            {span.text}
            {span.perDay === null ? null : (
              <>
                {', '}
                <em>{span.perDay}</em> {s.aDay}
              </>
            )}
          </>
        }
      >
        <Money text={formatAmount(result.total, result.currency)} />
      </AmountHero>
      {mixed ? <p className="amount-hero__sub">{t.currency.summaryNote(result.currency)}</p> : null}

      {/* By month (months), By day (a grid for a month, bars for a week) or the day's Expenses. */}
      {shape === 'months' ? (
        <Card id="summary-month" title={s.byMonth} className="summary-card">
          <MonthBars
            model={monthBars(result.byMonth, range, today, result.currency)}
            onOpen={(month) => open({ kind: 'month', month })}
          />
        </Card>
      ) : view.kind === 'day' ? (
        <Card id="summary-expenses" title={t.common.expenses} className="summary-card">
          <DayExpenses state={state} memberId={memberId} date={view.date} />
        </Card>
      ) : (
        <Card id="summary-day" title={s.byDay} className="summary-card">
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

      <SideOnWide wide={wide}>
        {shape === 'day' ? null : (
          <Card id="summary-category" title={s.byCategory} className="summary-card">
            <CategoryBars
              rows={categoryRows(state, result, scope, whole)}
              group={groupBudgetRow(state, result, scope, whole)}
            />
          </Card>
        )}
        <Card id="summary-member" title={s.byMember} className="summary-card">
          <MemberRows rows={result.byMember} currency={result.currency} />
        </Card>
      </SideOnWide>
    </>
  );
}

/** By category and By member: in the side column on a wide window (board DesktopSummary). */
function SideOnWide({ wide, children }: { wide: boolean; children: ReactNode }) {
  return wide ? <Side>{children}</Side> : children;
}
