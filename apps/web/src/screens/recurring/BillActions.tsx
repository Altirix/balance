import { lazy, Suspense, useState } from 'react';
import { useNavigate } from '../../app/router';
import type { RecurringRecord } from '@balance/core';
import { AddRow } from '../../components/Card';
import { PauseIcon, RepeatIcon } from '../../components/icons';
import { formatAmount } from '../../components/money';
import { deleteRecurring, pauseRecurring, resumeRecurring } from '../../features/recurring';
import type { ExpenseScreenContext } from '../../features/expenses/data';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { Notice } from '../../components/Notice';
import { notSaved } from '../../components/useSubmit';
import { useTask } from '../../components/useTask';
import { ManageCard } from '../presets/PresetActions';

const FormDateSheet = lazy(() => import('../../components/form/FormDateSheet'));

/** Pause or resume (from a date), and delete, of one saved bill; then the list opens. */
export function BillActions({ ctx, bill }: { ctx: ExpenseScreenContext; bill: RecurringRecord }) {
  const r = t.recurring;
  const navigate = useNavigate();
  const [resuming, setResuming] = useState(false);
  const action = useTask(notSaved);
  const who = { groupId: ctx.groupId, memberId: ctx.memberId };
  const today = dateInZone(ctx.timeZone);
  const title = bill.data.title;

  const done = (notice: string) =>
    navigate('/more/recurring', { replace: true, state: { notice } });

  function run(work: () => Promise<void>, notice: string) {
    action.run(async () => {
      await work();
      await done(notice);
    });
  }

  return (
    <ManageCard
      id="bill-actions-title"
      title={r.manage}
      name={title}
      removeName={r.row.remove(title)}
      meta={formatAmount(bill.data.amount, bill.data.currency)}
      confirm={{ title: r.confirmTitle, yes: r.confirmYes, body: r.confirmBody }}
      onDelete={async () => {
        await deleteRecurring(who, bill);
        await done(r.deleted(title));
      }}
    >
      <Notice tone="error" role="alert">
        {action.problem && t.common.changeNotSaved}
      </Notice>
      {bill.paused ? (
        <AddRow
          label={r.row.resumeShort}
          name={r.row.resume(title)}
          Icon={RepeatIcon}
          onClick={() => setResuming(true)}
        />
      ) : (
        <AddRow
          label={r.row.pauseShort}
          name={r.row.pause(title)}
          Icon={PauseIcon}
          onClick={() => run(() => pauseRecurring(who, bill), r.paused(title))}
        />
      )}
      {resuming ? (
        <Suspense fallback={null}>
          <FormDateSheet
            value={today}
            today={today}
            state={ctx.state}
            title={r.resume.date}
            note={r.resume.hint}
            later
            onUse={(day) =>
              run(
                () => resumeRecurring(who, bill, day),
                r.resumed(title, formatShortDate(day, today)),
              )
            }
            onClose={() => setResuming(false)}
          />
        </Suspense>
      ) : null}
    </ManageCard>
  );
}
