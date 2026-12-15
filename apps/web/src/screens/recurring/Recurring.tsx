import type { ProjectionState, RecurringRecord } from '@balance/core';
import { useNavigate } from '../../app/router';
import { useArrivalNotice } from '../../components/useArrivalNotice';
import { formatAmount } from '../../features/currency/format';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { billSchedule, liveBills } from '../../features/recurring';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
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
          {bills.map((bill) => (
            <LinkRow
              key={bill.id}
              to={`/more/recurring/${bill.id}`}
              label={bill.data.title}
              sub={<BillState state={ctx.state} bill={bill} today={today} />}
              value={formatAmount(bill.data.amount, bill.data.currency)}
            />
          ))}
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

/** The second line of a bill: the next run or why there is none, its status, a resume date. */
function BillState(props: { state: ProjectionState; bill: RecurringRecord; today: string }) {
  const { bill, today } = props;
  const r = t.recurring;
  const schedule = billSchedule(props.state, bill, today);
  const next = schedule.upcoming[0];
  return (
    <>
      {schedule.broken ? (
        <span className="field__error">{r.row.broken}</span>
      ) : schedule.status === 'paused' ? (
        r.row.nextPaused
      ) : schedule.next === null || next === undefined ? (
        r.row.nextNone
      ) : (
        (schedule.due ? r.row.nextDue : r.row.next)(formatShortDate(next, today))
      )}
      {schedule.status !== 'active' ? <> · {r.status[schedule.status]}</> : null}
      {bill.resumeFrom !== null && !bill.paused ? (
        <> · {r.row.resumedFrom(formatShortDate(bill.resumeFrom, today))}</>
      ) : null}
    </>
  );
}
