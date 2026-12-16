import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { formatAmount } from '../../features/currency/format';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { billSchedule, liveBills } from '../../features/recurring';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';

import '../../styles/compact-list.css';

/**
 * Recurring bill list (F05): one short row for each bill (title, amount, next run, status).
 * A row opens the editor, where Pause, Resume, and Delete are.
 */
export function Recurring() {
  const ctx = useExpenseScreenContext();
  const location = useLocation();
  const navigate = useNavigate();
  const [notice] = useState<string | null>(
    (location.state as { notice?: string } | null)?.notice ?? null,
  );
  const arrivedWithNotice = (location.state as { notice?: string } | null)?.notice !== undefined;

  // The "saved" notice is shown once: drop it from the history entry, so that leaving and
  // coming back (or going back to this entry) does not show it again.
  useEffect(() => {
    if (arrivedWithNotice) void navigate(location.pathname + location.search, { replace: true });
  }, [arrivedWithNotice, location.pathname, location.search, navigate]);
  const r = t.recurring;

  if (ctx === null) {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={r.title} backTo="/more" />
        <p role="status" className="field__hint">
          {r.loading}
        </p>
      </section>
    );
  }

  const today = dateInZone(ctx.timeZone);
  const bills = liveBills(ctx.state);

  return (
    <section aria-labelledby="screen-title" className="stack presets">
      <PageHeader title={r.title} backTo="/more" />

      <Link className="button" to="/more/recurring/new">
        {r.create}
      </Link>

      {notice !== null ? (
        <p role="status" className="notice notice--success">
          {notice}
        </p>
      ) : null}

      {bills.length === 0 ? (
        <div className="empty-state">
          <p className="empty-state__title">{r.empty}</p>
          <p className="field__hint">{r.emptyHint}</p>
        </div>
      ) : (
        <ul className="bill-list" aria-label={r.listLabel}>
          {bills.map((bill) => {
            const { data } = bill;
            const schedule = billSchedule(ctx.state, bill, today);
            const title = data.title;
            const next = schedule.upcoming[0];
            return (
              <li key={bill.id}>
                <Link className="bill-link" to={`/more/recurring/${bill.id}`}>
                  <span className="bill-link__title" title={title}>
                    {title}
                  </span>
                  <span className="bill-link__amount">
                    {formatAmount(data.amount, data.currency)}
                  </span>
                  <span className="bill-link__meta">
                    {schedule.broken ? (
                      <span className="field__error">{r.row.broken}</span>
                    ) : schedule.status === 'paused' ? (
                      <span>{r.row.nextPaused}</span>
                    ) : schedule.next === null || next === undefined ? (
                      <span>{r.row.nextNone}</span>
                    ) : (
                      <span>
                        {(schedule.due ? r.row.nextDue : r.row.next)(formatShortDate(next, today))}
                      </span>
                    )}
                    {schedule.status !== 'active' ? (
                      <span
                        className={`badge bill-row__status bill-row__status--${schedule.status}`}
                      >
                        {r.status[schedule.status]}
                      </span>
                    ) : null}
                    {bill.resumeFrom !== null && !bill.paused ? (
                      <span>{r.row.resumedFrom(formatShortDate(bill.resumeFrom, today))}</span>
                    ) : null}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
