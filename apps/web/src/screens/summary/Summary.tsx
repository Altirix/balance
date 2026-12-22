import { formatDayShort } from '../../group/format';
import { lazy, Suspense, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ProjectionState, Summary as SummaryResult, SummaryRange } from '@balance/core';
import { useGroupView } from '../../features/settlements/group-view';
import { formatAmount } from '../../components/money';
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
  crumbOf,
  isPresetKey,
  type RangeKey,
  type SummaryView,
  summaryOf,
} from '../../features/summary';
import { t } from '../../i18n';
import { ScreenBar, Side } from '../../components/HeaderSlot';
import { useLocation } from '../../app/router';
import { useWide } from '../../features/layout/wide';
import { AmountHero, Money } from '../../components/AmountHero';
import { Card, List } from '../../components/Card';
import { TabBack } from '../../components/TabBack';
import { GroupName } from '../../components/GroupName';
import { EmptyState } from '../../components/EmptyState';
import { ChartIcon, ChevronRightIcon, CloseIcon } from '../../components/icons';
import { PeriodControl } from '../../components/PeriodControl';
import { CategoryBars } from './CategoryBars';
import { DayExpenses, MemberRows, MonthBars, WeekBars } from './Cards';
import { DayHeat } from './DayHeat';
import { swapContent } from '../../app/screen-move';
import '../../styles/summary.css';

/** The periods the Summary offers (gap 82): other months, weeks and days are opened from them. */
const SUMMARY_KEYS: readonly RangeKey[] = ['thisMonth', 'thisYear', 'all', 'custom'];

const START: SummaryView = { kind: 'preset', key: 'thisMonth' };

const FormDateSheet = lazy(() => import('../../components/form/FormDateSheet'));

type Custom = Extract<SummaryView, { kind: 'custom' }>;
type End = 'from' | 'to';

/**
 * Summary tab (F15, D23; boards Summaries, SummaryYearCompact, SummaryMonthOpened,
 * SummaryWeekOpened, SummaryDayOpened, SummaryCustom): the group and the period in the header,
 * the period control, the total spent together, then white cards. A month, week or day opens from
 * the cards and stacks on the period; a breadcrumb then replaces the period control (gap 98).
 * Computed on the device.
 */
export function Summary() {
  const g = useGroupView();
  const state = g?.counted;
  const s = t.summary;
  // Another screen may open a view on top of this month (the By day card on wide Balances).
  const asked = askedView(useLocation().state);
  const [trail, setTrail] = useState<readonly SummaryView[]>(() =>
    asked === undefined ? [START] : [START, asked],
  );
  const base = trail[0] ?? START;
  const view = trail[trail.length - 1] ?? START;
  const opened = trail.length > 1;
  const today = g?.today ?? '';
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
        <GroupName name={state?.group?.data.name ?? ''} />
        {wide ? <p className="page-header__title">{t.nav.summaries}</p> : null}
        <p className="text-meta summary__period">{headerOf(view, today)}</p>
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
          memberId={g?.memberId ?? ''}
          tones={g?.tones ?? new Map()}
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
  state: ProjectionState;
  result: SummaryResult;
  view: SummaryView;
  range: SummaryRange;
  today: string;
  memberId: string;
  /** Avatar tones by member (as on Balances). */
  tones: ReadonlyMap<string, number>;
  open: (view: SummaryView) => void;
}

/** The total and the white cards of a view with spending. */
function Report({ state, result, view, range, today, memberId, tones, open }: ReportProps) {
  const s = t.summary;
  const wide = useWide();
  const shape = shapeOf(view);
  const whole = shape === 'months';
  const scope = shape === 'week' ? null : budgetScopeOf(view, today);
  const span = spanLine(result, shape, range, view.kind === 'week' || view.kind === 'custom');
  const mine = result.byMember.find((m) => m.memberId === memberId);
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
            {mine === undefined ? null : (
              <>
                {t.expenses.detail.yourShare}{' '}
                <strong>{formatAmount(mine.share, result.currency)}</strong>
                <br />{' '}
              </>
            )}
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
        <Card id="summary-month" title={s.byMonth} className="split-card--even">
          <MonthBars
            model={monthBars(result.byMonth, range, today, result.currency)}
            onOpen={(month) => open({ kind: 'month', month })}
          />
        </Card>
      ) : view.kind === 'day' ? (
        <List id="summary-expenses" title={t.common.expenses}>
          <DayExpenses state={state} memberId={memberId} date={view.date} />
        </List>
      ) : (
        <Card id="summary-day" title={s.byDay} className="split-card--even">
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
        <Card id="summary-category" title={s.byCategory} className="split-card--even">
          <CategoryBars
            rows={categoryRows(state, result, scope, whole)}
            group={groupBudgetRow(state, result, scope, whole)}
          />
        </Card>
        <Card id="summary-member" title={s.byMember} className="split-card--even">
          <MemberRows rows={result.byMember} currency={result.currency} tones={tones} />
        </Card>
      </SideOnWide>
    </>
  );
}

/** By category and By member: in the side column on a wide window (board DesktopSummary). */
function SideOnWide({ wide, children }: { wide: boolean; children: ReactNode }) {
  return wide ? <Side>{children}</Side> : children;
}

interface SummaryCrumbsProps {
  trail: readonly SummaryView[];
  today: string;
  /** Goes back to the step at `index` of the trail. */
  onStep: (index: number) => void;
  /** Closes the opened views: back to the period control. */
  onClose: () => void;
}

/**
 * The breadcrumb that replaces the period control on an opened month, week or day (gap 98, C2;
 * boards SummaryMonthOpened, SummaryWeekOpened, SummaryDayOpened): × closes, earlier steps are
 * chips that go back to them, and the current step is dark. The path is how you got there.
 */
function SummaryCrumbs({ trail, today, onStep, onClose }: SummaryCrumbsProps) {
  const s = t.summary;
  const last = trail.length - 1;
  const list = useRef<HTMLOListElement>(null);
  // A path wider than the screen scrolls so the current step shows.
  useLayoutEffect(() => {
    const el = list.current;
    if (el !== null) el.scrollLeft = el.scrollWidth;
  }, [trail]);
  return (
    <nav className="crumbs" aria-label={s.crumbs}>
      <button type="button" className="crumbs__close" aria-label={s.crumbsClose} onClick={onClose}>
        <CloseIcon className="icon" />
      </button>
      <ol ref={list} className="crumbs__list">
        {trail.map((view, index) => {
          const label = crumbOf(view, today);
          return (
            // A step opens inside the one before: each view is in the trail once.
            <li key={JSON.stringify(view)} className="crumbs__item">
              {index > 0 ? <ChevronRightIcon className="icon crumbs__sep" /> : null}
              {index === last ? (
                <span className="crumbs__step crumbs__step--current" aria-current="page">
                  {label}
                </span>
              ) : (
                <button
                  type="button"
                  className="crumbs__step"
                  aria-label={s.backTo(label)}
                  onClick={() => onStep(index)}
                >
                  {label}
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/**
 * From and To under the period control (board SummaryCustom). Each box shows its day and opens
 * the app's date sheet (board AddExpenseDate) titled like the box. The range stays in order: a
 * From after To moves To, and back.
 */
function CustomRange({
  view,
  today,
  state,
  onChange,
}: {
  view: Custom;
  today: string;
  state: ProjectionState;
  onChange: (next: Custom) => void;
}) {
  const uid = useId();
  const [open, setOpen] = useState<End | null>(null);
  const set = (end: End, value: string) => {
    const next = { ...view, [end]: value };
    if (next.from > next.to) {
      if (end === 'from') next.to = value;
      else next.from = value;
    }
    onChange(next);
  };
  return (
    <div className="summary-custom">
      {(['from', 'to'] as const).map((end) => (
        // Named "From" or "To", like the form's date rows; the day is read as its description.
        <button
          key={end}
          type="button"
          className="summary-custom__box"
          aria-haspopup="dialog"
          aria-labelledby={`${uid}-${end}`}
          aria-describedby={`${uid}-${end}-day`}
          onClick={() => setOpen(end)}
        >
          <span id={`${uid}-${end}`} className="summary-custom__label">
            {t.common[end]}
          </span>
          <span id={`${uid}-${end}-day`} className="summary-custom__value">
            {formatDayShort(view[end])}
          </span>
        </button>
      ))}
      {open === null ? null : (
        <Suspense fallback={null}>
          <FormDateSheet
            value={view[open]}
            today={today}
            state={state}
            title={t.common[open]}
            onUse={(day) => set(open, day)}
            onClose={() => setOpen(null)}
          />
        </Suspense>
      )}
    </div>
  );
}
