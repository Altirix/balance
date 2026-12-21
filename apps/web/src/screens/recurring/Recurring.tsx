import type { ProjectionState, RecurringRecord } from '@balance/core';
import { formatAmount } from '../../components/money';
import {
  type BillSchedule,
  billSchedule,
  type BillSummary,
  billSummary,
  liveBills,
} from '../../features/recurring';
import { formatMonth, formatShortDate, formatWeekday } from '../../group/format';
import { LinkRow } from '../../components/Card';
import { CategoryTile } from '../../components/CategoryTile';
import { categoryVisual } from '../../components/category-visual';
import { ListPage } from '../presets/Presets';
import { t } from '../../i18n';

/** Recurring bill list (F05, sheet 10). A row opens the editor. */
export function Recurring() {
  const r = t.recurring;
  return (
    <ListPage
      title={r.title}
      loading={r.loading}
      cardId="bills-card-title"
      listLabel={r.listLabel}
      newLabel={t.common.newRecurringBill}
      newPath="/more/recurring/new"
      hint={r.hint}
      rows={(ctx) => {
        const { today } = ctx;
        return liveBills(ctx.state).map((bill) => {
          const summary = billSummary(ctx.state, bill, today);
          const amount = formatAmount(summary.amount, bill.data.currency);
          return (
            <LinkRow
              key={bill.id}
              lead={<CategoryTile visual={categoryVisual(ctx.state, bill.data.category_id)} />}
              to={`/more/recurring/${bill.id}`}
              label={bill.data.title}
              sub={<BillState state={ctx.state} bill={bill} summary={summary} today={today} />}
              value={summary.varies ? `≈ ${amount}` : amount}
            />
          );
        });
      }}
    />
  );
}

/** "Daily", "Monthly · 19th", "Weekly · Mon" or "Yearly · 19 Aug": how often the bill runs. */
function everyText(bill: RecurringRecord, today: string): string {
  const r = t.recurring.row;
  const { frequency, anchor_date: anchor, day_of_month: day } = bill.data;
  const every = r.every[frequency];
  if (frequency === 'daily') return every;
  if (frequency === 'weekly') return `${every} · ${formatWeekday(anchor)}`;
  if (frequency === 'yearly')
    return `${every} · ${formatShortDate(anchor, today.slice(0, 4) + anchor.slice(4))}`;
  return `${every} · ${r.day(day ?? Number(anchor.slice(8, 10)))}`;
}

/** "40 runs since Aug 2023"; a varying bill says only "30 runs". Null before the first run. */
function runsText(summary: BillSummary): string | null {
  const r = t.recurring.row;
  if (summary.firstRun === null) return null;
  if (summary.varies) return r.runs(summary.runs);
  return `${r.runs(summary.runs)} ${r.since(formatMonth(summary.firstRun))}`;
}

/** The next run, or why there is none. */
function nextText(schedule: BillSchedule, today: string): string {
  const r = t.recurring.row;
  const next = schedule.upcoming[0];
  if (schedule.status === 'paused') return r.nextPaused;
  if (schedule.next === null || next === undefined) return r.nextNone;
  return (schedule.due ? r.nextDue : r.next)(formatShortDate(next, today));
}

/**
 * How often it runs, "amount varies", its runs since when (else the next run, also while one is
 * due), its status and a resume date (16 Dec).
 */
function BillState(props: {
  state: ProjectionState;
  bill: RecurringRecord;
  summary: BillSummary;
  today: string;
}) {
  const { bill, today } = props;
  const r = t.recurring;
  const schedule = billSchedule(props.state, bill, today);
  return (
    <>
      {everyText(bill, today)}
      {props.summary.varies ? <> · {r.row.varies}</> : null}
      {' · '}
      {schedule.broken ? (
        <span className="field__error">{r.row.broken}</span>
      ) : (
        (runsText(props.summary) ?? nextText(schedule, today))
      )}
      {/* A run that waits for the worker still says so once the bill has runs. */}
      {schedule.due && runsText(props.summary) !== null ? (
        <> · {nextText(schedule, today)}</>
      ) : null}
      {schedule.status !== 'active' ? <> · {r.status[schedule.status]}</> : null}
      {bill.resumeFrom !== null && !bill.paused ? (
        <> · {r.row.resumedFrom(formatShortDate(bill.resumeFrom, today))}</>
      ) : null}
    </>
  );
}
