import { useMemo, useState } from 'react';
import { summarize } from '@balance/core';
import { wholeMonthOf } from '../../features/budget/month';
import { useGroupState } from '../../features/expenses/state';
import { todayOf } from '../../features/settlements/actions';
import {
  budgetScopeOf,
  defaultCustom,
  headerOf,
  rangeOfView,
  shapeOf,
  type PresetKey,
  type RangeKey,
  type SummaryView,
} from '../../features/summary';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { ScreenBar } from '../../components/HeaderSlot';
import { PeriodControl } from '../../components/PeriodControl';
import { ChevronLeftIcon } from '../../components/icons';
import { BudgetSection } from './BudgetSection';
import { CustomRange } from './CustomRange';
import { EmptyRange, TotalSection } from './SummaryParts';
import { SummaryCards } from './SummaryCards';
import '../../styles/summary.css';

/** The periods the Summary offers (gap 82): other months, weeks and days are opened from them. */
const SUMMARY_KEYS: readonly RangeKey[] = ['thisMonth', 'thisYear', 'all', 'custom'];

const START: SummaryView = { kind: 'preset', key: 'thisMonth' };

/**
 * Summary tab (F15, D23; boards Summaries, SummaryYearCompact, SummaryMonthOpened,
 * SummaryWeekOpened, SummaryDayOpened, SummaryCustom): the group and the period in the header,
 * the period control, the total spent together, then white cards. A month, week or day opens from
 * the cards and stacks on the period; Back returns one step. Computed on the device.
 */
export function Summary() {
  const session = useGroupSession();
  const groupId = session.status === 'ready' ? session.group.group_id : undefined;
  const memberId = session.status === 'ready' ? session.memberId : '';
  const state = useGroupState(groupId);
  const s = t.summary;
  const [trail, setTrail] = useState<readonly SummaryView[]>([START]);
  const base = trail[0] ?? START;
  const view = trail[trail.length - 1] ?? START;
  const today = state ? todayOf(state) : '';

  const range = useMemo(() => rangeOfView(view, today), [view, today]);
  const result = useMemo(() => (state ? summarize(state, range) : null), [state, range]);
  const pick = (key: RangeKey) =>
    setTrail([key === 'custom' ? defaultCustom(today) : { kind: 'preset', key: key as PresetKey }]);
  const open = (next: SummaryView) => setTrail([...trail, next]);
  const back = trail[trail.length - 2];

  const budget =
    state && state.group && groupId !== undefined ? (
      <BudgetSection
        state={state}
        who={{ groupId, memberId }}
        currency={state.group.data.base_currency}
        month={wholeMonthOf(range) === null ? null : result}
      />
    ) : null;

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
      <PeriodControl
        value={back !== undefined ? null : base.kind === 'custom' ? 'custom' : baseKey(base)}
        label={s.rangeLabel}
        onChange={pick}
        keys={SUMMARY_KEYS}
      />
      {base.kind === 'custom' && back === undefined ? (
        <CustomRange view={base} onChange={(next) => setTrail([next])} />
      ) : null}
      {back === undefined ? null : (
        <button
          type="button"
          className="summary__back"
          onClick={() => setTrail(trail.slice(0, -1))}
        >
          <ChevronLeftIcon className="icon" />
          {s.backTo(headerOf(back, today))}
        </button>
      )}

      {!state ? (
        <p role="status" className="field__hint">
          {s.loading}
        </p>
      ) : null}

      {result && result.count === 0 ? <EmptyRange view={view} onRange={pick} /> : null}
      {result && result.count === 0 ? budget : null}

      {state && result && result.count > 0 ? (
        <>
          <TotalSection
            result={result}
            state={state}
            shape={shapeOf(view)}
            range={range}
            wholeSpan={view.kind === 'week' || view.kind === 'custom'}
          />
          <SummaryCards
            result={result}
            state={state}
            memberId={memberId}
            view={view}
            range={range}
            today={today}
            budgetScope={budgetScopeOf(view, today)}
            onOpen={open}
          />
          {budget}
        </>
      ) : null}
    </section>
  );
}

function baseKey(view: SummaryView): RangeKey | null {
  return view.kind === 'preset' ? view.key : null;
}
