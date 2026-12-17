import type { ProjectionState, RecurringRecord } from '@balance/core';
import { useNavigate } from '../../app/router';
import { useArrivalNotice } from '../../components/useArrivalNotice';
import { formatAmount } from '../../features/currency/format';
import { useExpenseScreenContext } from '../../features/expenses/state';
import {
  type BillSchedule,
  billSchedule,
  type BillSummary,
  billSummary,
  liveBills,
} from '../../features/recurring';
import { dateInZone } from '../../group/events';
import { formatMonthYear, formatShortDate } from '../../group/format';
import { PageHeader } from '../../components/PageHeader';
import { LoadingScreen } from '../../components/LoadingScreen';
import { AddRow, Card, LinkRow, Rows } from '../../components/Card';
import { t } from '../../i18n';

/**
 * Recurring bill list (F05, sheet 10): a card with a row for each bill (title, amount, next run,
 * status) and "New recurring bill" as its last row. A row opens the editor, where Pause, Resume,
 * and Delete are.
 */
export function Recurring() {
  const ctx = useExpenseScreenContext();
  const notice = useArrivalNotice();
  const navigate = useNavigate();
  const r = t.recurring;

  if (ctx === null) {
    return <LoadingScreen title={r.title} backTo="/more" text={r.loading} />;
  }

  const today = dateInZone(ctx.timeZone);
  const bills = liveBills(ctx.state);

  return (
    <section aria-labelledby="screen-title" className="stack">
      <PageHeader title={r.title} backTo="/more" />

      {notice !== null ? (
        <p role="status" className="notice notice--success">
          {notice}
        </p>
      ) : null}

      <Card id="bills-card-title" title={r.title}>
        <Rows label={r.listLabel}>
          {bills.map((bill) => {
            const summary = billSummary(ctx.state, bill, today);
            const amount = formatAmount(summary.amount, bill.data.currency);
            return (
              <LinkRow
                key={bill.id}
                to={`/more/recurring/${bill.id}`}
                label={bill.data.title}
                sub={<BillState state={ctx.state} bill={bill} summary={summary} today={today} />}
                value={summary.varies ? `≈ ${amount}` : amount}
              />
            );
          })}
          <li>
            <AddRow
              label={t.common.newRecurringBill}
              onClick={() => void navigate('/more/recurring/new')}
            />
          </li>
        </Rows>
      </Card>
      <p className="card-hint">{r.hint}</p>
    </section>
  );
}

/** "Monthly · 19th", "Weekly · Mon" or "Yearly · 19 Aug": how often the bill runs. */
function everyText(bill: RecurringRecord, today: string): string {
  const r = t.recurring.row;
  const { frequency, anchor_date: anchor, day_of_month: day } = bill.data;
  const every = r.every[frequency];
  if (frequency === 'weekly') {
    const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });
    return `${every} · ${weekday.format(new Date(Date.parse(anchor)))}`;
  }
  if (frequency === 'yearly')
    return `${every} · ${formatShortDate(anchor, today.slice(0, 4) + anchor.slice(4))}`;
  return `${every} · ${r.day(day ?? Number(anchor.slice(8, 10)))}`;
}

/** "40 runs since Aug 2023"; a varying bill says only "30 runs". Null before the first run. */
function runsText(summary: BillSummary): string | null {
  const r = t.recurring.row;
  if (summary.firstRun === null) return null;
  if (summary.varies) return r.runs(summary.runs);
  return `${r.runs(summary.runs)} ${r.since(formatMonthYear(summary.firstRun))}`;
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
 * The second line of a bill (16 Dec): how often it runs, "amount varies", how many runs it made
 * and since when. Before its first run, or while a run is due, the next run. Then its status and
 * a resume date.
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
