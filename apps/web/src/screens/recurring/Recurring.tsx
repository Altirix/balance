import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { IsoDate, MAX_YEAR, MIN_YEAR } from '@balance/schema';
import type { RecurringRecord } from '@balance/core';
import { formatAmount } from '../../features/currency/format';
import { memberName } from '../../features/expenses/members';
import { useExpenseScreenContext } from '../../features/expenses/state';
import {
  billSchedule,
  deleteRecurring,
  describeSchedule,
  liveBills,
  pauseRecurring,
  resumeRecurring,
} from '../../features/recurring';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';

type Panel = { id: string; kind: 'resume' | 'delete' } | null;

const MIN_DATE = `${MIN_YEAR}-01-01`;
const MAX_DATE = `${MAX_YEAR}-12-31`;

/** Recurring bill list (F05): schedule in words, next run, status, and the bill actions. */
export function Recurring() {
  const ctx = useExpenseScreenContext();
  const location = useLocation();
  const navigate = useNavigate();
  const [panel, setPanel] = useState<Panel>(null);
  const [resumeDate, setResumeDate] = useState('');
  const [dateError, setDateError] = useState(false);
  const [notice, setNotice] = useState<string | null>(
    (location.state as { notice?: string } | null)?.notice ?? null,
  );
  const [failed, setFailed] = useState(false);
  const arrivedWithNotice = (location.state as { notice?: string } | null)?.notice !== undefined;

  // The "saved" notice is shown once: drop it from the history entry, so that leaving and
  // coming back (or going back to this entry) does not show it again.
  useEffect(() => {
    if (arrivedWithNotice) navigate(location.pathname + location.search, { replace: true });
  }, [arrivedWithNotice, location.pathname, location.search, navigate]);
  const r = t.recurring;

  if (ctx === null) {
    return (
      <section aria-labelledby="screen-title">
        <h1 id="screen-title">{r.title}</h1>
        <p role="status" className="field__hint">
          {r.loading}
        </p>
      </section>
    );
  }

  const who = { groupId: ctx.groupId, memberId: ctx.memberId };
  const today = dateInZone(ctx.timeZone);
  const bills = liveBills(ctx.state);

  async function run(action: () => Promise<void>, message: string) {
    setFailed(false);
    try {
      await action();
      setNotice(message);
      setPanel(null);
    } catch {
      setFailed(true);
    }
  }

  function openPanel(bill: RecurringRecord, kind: 'resume' | 'delete') {
    setNotice(null);
    setFailed(false);
    setDateError(false);
    setResumeDate(today);
    setPanel({ id: bill.id, kind });
  }

  function submitResume(event: FormEvent, bill: RecurringRecord) {
    event.preventDefault();
    if (!IsoDate.safeParse(resumeDate).success) {
      setDateError(true);
      return;
    }
    setDateError(false);
    void run(
      () => resumeRecurring(who, bill, resumeDate),
      r.resumed(bill.data.title, formatShortDate(resumeDate, today)),
    );
  }

  return (
    <section aria-labelledby="screen-title" className="stack presets">
      <h1 id="screen-title">{r.title}</h1>

      {notice !== null ? (
        <p role="status" className="notice">
          {notice}
        </p>
      ) : null}
      {failed ? (
        <p role="alert" className="notice notice--error">
          {r.errorFailed}
        </p>
      ) : null}

      {bills.length === 0 ? (
        <div className="empty">
          <p>{r.empty}</p>
          <p className="field__hint">{r.emptyHint}</p>
        </div>
      ) : (
        <ul className="preset-list" aria-label={r.listLabel}>
          {bills.map((bill) => {
            const { data } = bill;
            const schedule = billSchedule(ctx.state, bill, today);
            const title = data.title;
            const dates = schedule.upcoming.map((d) => formatShortDate(d, today));
            const open = panel?.id === bill.id ? panel.kind : null;
            return (
              <li key={bill.id} className="preset-row bill-row">
                <span className="preset-row__main">
                  <span className="preset-row__name">{title}</span>
                  <span>
                    {formatAmount(data.amount, data.currency)}
                    <span className={`badge bill-row__status bill-row__status--${schedule.status}`}>
                      {r.status[schedule.status]}
                    </span>
                  </span>
                  <span className="field__hint">{describeSchedule(data)}</span>
                  <span className="field__hint">
                    {r.row.paidBy(memberName(ctx.state, data.payer_member_id))}
                  </span>
                  {schedule.broken ? (
                    <span className="field__error">{r.row.broken}</span>
                  ) : schedule.status === 'paused' ? (
                    <span className="field__hint">{r.row.nextPaused}</span>
                  ) : schedule.next === null ? (
                    <span className="field__hint">{r.row.nextNone}</span>
                  ) : (
                    <>
                      <span className="field__hint">
                        {(schedule.due ? r.row.nextDue : r.row.next)(dates[0] ?? '')}
                      </span>
                      {dates.length > 1 ? (
                        <span className="field__hint">
                          {r.row.upcoming(dates.slice(1).join(', '))}
                        </span>
                      ) : null}
                    </>
                  )}
                  {bill.resumeFrom !== null && !bill.paused ? (
                    <span className="field__hint">
                      {r.row.resumedFrom(formatShortDate(bill.resumeFrom, today))}
                    </span>
                  ) : null}
                </span>

                {open === 'delete' ? (
                  <div
                    className="stack preset-row__actions"
                    role="group"
                    aria-label={r.confirmDelete(title)}
                  >
                    <p>{r.confirmDelete(title)}</p>
                    <div className="button-row">
                      <button
                        type="button"
                        className="button"
                        onClick={() => void run(() => deleteRecurring(who, bill), r.deleted(title))}
                      >
                        {r.confirmYes}
                      </button>
                      <button
                        type="button"
                        className="button button--secondary"
                        onClick={() => setPanel(null)}
                      >
                        {r.confirmNo}
                      </button>
                    </div>
                  </div>
                ) : open === 'resume' ? (
                  <form
                    className="stack preset-row__actions"
                    aria-label={r.resume.title(title)}
                    onSubmit={(e) => submitResume(e, bill)}
                    noValidate
                  >
                    <div className="field">
                      <label className="field__label" htmlFor={`resume-${bill.id}`}>
                        {r.resume.date}
                      </label>
                      <input
                        id={`resume-${bill.id}`}
                        className="input"
                        type="date"
                        min={MIN_DATE}
                        max={MAX_DATE}
                        value={resumeDate}
                        onChange={(e) => setResumeDate(e.target.value)}
                        aria-invalid={dateError ? true : undefined}
                        aria-describedby={`resume-${bill.id}-hint${dateError ? ` resume-${bill.id}-error` : ''}`}
                      />
                      <p id={`resume-${bill.id}-hint`} className="field__hint">
                        {r.resume.hint}
                      </p>
                      {dateError ? (
                        <p id={`resume-${bill.id}-error`} className="field__error">
                          {r.resume.errorDate}
                        </p>
                      ) : null}
                    </div>
                    <div className="button-row">
                      <button type="submit" className="button">
                        {r.resume.confirm}
                      </button>
                      <button
                        type="button"
                        className="button button--secondary"
                        onClick={() => setPanel(null)}
                      >
                        {r.resume.cancel}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="preset-row__actions">
                    <Link
                      className="button button--secondary"
                      to={`/more/recurring/${bill.id}`}
                      aria-label={r.row.edit(title)}
                    >
                      {r.row.editShort}
                    </Link>
                    {bill.paused ? (
                      <button
                        type="button"
                        className="button button--secondary"
                        aria-label={r.row.resume(title)}
                        onClick={() => openPanel(bill, 'resume')}
                      >
                        {r.row.resumeShort}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="button button--secondary"
                        aria-label={r.row.pause(title)}
                        onClick={() => {
                          setNotice(null);
                          void run(() => pauseRecurring(who, bill), r.paused(title));
                        }}
                      >
                        {r.row.pauseShort}
                      </button>
                    )}
                    <button
                      type="button"
                      className="button button--secondary"
                      aria-label={r.row.remove(title)}
                      onClick={() => openPanel(bill, 'delete')}
                    >
                      {r.row.removeShort}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <Link className="button" to="/more/recurring/new">
        {r.create}
      </Link>
    </section>
  );
}
