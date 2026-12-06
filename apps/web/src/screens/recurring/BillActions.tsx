import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { IsoDate, MAX_YEAR, MIN_YEAR } from '@balance/schema';
import type { RecurringRecord } from '@balance/core';
import { deleteRecurring, pauseRecurring, resumeRecurring } from '../../features/recurring';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';

const MIN_DATE = `${MIN_YEAR}-01-01`;
const MAX_DATE = `${MAX_YEAR}-12-31`;

type Panel = 'resume' | 'delete' | null;

interface BillActionsProps {
  ctx: ExpenseScreenContext;
  bill: RecurringRecord;
}

/**
 * Pause or resume, and delete, of one saved bill. They live in the editor so that the list rows
 * stay short. Each one is an event like before. After it the list opens with the result.
 */
export function BillActions({ ctx, bill }: BillActionsProps) {
  const r = t.recurring;
  const navigate = useNavigate();
  const [panel, setPanel] = useState<Panel>(null);
  const [resumeDate, setResumeDate] = useState('');
  const [dateError, setDateError] = useState(false);
  const [failed, setFailed] = useState(false);
  const who = { groupId: ctx.groupId, memberId: ctx.memberId };
  const today = dateInZone(ctx.timeZone);
  const title = bill.data.title;

  async function run(action: () => Promise<void>, notice: string) {
    setFailed(false);
    try {
      await action();
      void navigate('/more/recurring', { replace: true, state: { notice } });
    } catch {
      setFailed(true);
    }
  }

  function openPanel(kind: 'resume' | 'delete') {
    setFailed(false);
    setDateError(false);
    setResumeDate(today);
    setPanel(kind);
  }

  function submitResume(event: FormEvent) {
    event.preventDefault();
    if (!IsoDate.safeParse(resumeDate).success) {
      setDateError(true);
      return;
    }
    setDateError(false);
    void run(
      () => resumeRecurring(who, bill, resumeDate),
      r.resumed(title, formatShortDate(resumeDate, today)),
    );
  }

  return (
    <section className="bill-actions" aria-labelledby="bill-actions-title">
      <h2 id="bill-actions-title">{r.manage}</h2>
      {failed ? (
        <p role="alert" className="notice notice--error">
          {r.errorFailed}
        </p>
      ) : null}

      {panel === 'delete' ? (
        <div className="stack" role="group" aria-label={r.confirmDelete(title)}>
          <p>{r.confirmDelete(title)}</p>
          <div className="button-row">
            <button
              type="button"
              className="button button--danger"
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
      ) : panel === 'resume' ? (
        <form
          className="stack"
          aria-label={r.resume.title(title)}
          onSubmit={submitResume}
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
        <div className="button-row">
          {bill.paused ? (
            <button
              type="button"
              className="button button--secondary"
              aria-label={r.row.resume(title)}
              onClick={() => openPanel('resume')}
            >
              {r.row.resumeShort}
            </button>
          ) : (
            <button
              type="button"
              className="button button--secondary"
              aria-label={r.row.pause(title)}
              onClick={() => void run(() => pauseRecurring(who, bill), r.paused(title))}
            >
              {r.row.pauseShort}
            </button>
          )}
          <button
            type="button"
            className="button button--danger"
            aria-label={r.row.remove(title)}
            onClick={() => openPanel('delete')}
          >
            {r.row.removeShort}
          </button>
        </div>
      )}
    </section>
  );
}
