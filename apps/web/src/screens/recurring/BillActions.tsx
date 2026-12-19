import { lazy, Suspense, useRef, useState } from 'react';
import { useNavigate } from '../../app/router';
import type { RecurringRecord } from '@balance/core';
import { AddRow, Card } from '../../components/Card';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { PauseIcon, RepeatIcon, TrashIcon } from '../../components/icons';
import { formatAmount } from '../../features/currency/format';
import { deleteRecurring, pauseRecurring, resumeRecurring } from '../../features/recurring';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { Notice } from '../../components/Notice';
import { notSaved } from '../../features/layout/submit';
import { useTask } from '../../features/layout/task';

const FormDateSheet = lazy(() => import('../../components/form/FormDateSheet'));

interface BillActionsProps {
  ctx: ExpenseScreenContext;
  bill: RecurringRecord;
}

/**
 * Pause or resume, and delete, of one saved bill, as rows of a card. Resume opens the date sheet
 * for the day runs start again; Delete opens the confirm sheet. After each, the list opens with
 * the result.
 */
export function BillActions({ ctx, bill }: BillActionsProps) {
  const r = t.recurring;
  const navigate = useNavigate();
  const [sheet, setSheet] = useState<'resume' | 'delete' | null>(null);
  const action = useTask(notSaved);
  const deleteRef = useRef<HTMLButtonElement>(null);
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
    <Card id="bill-actions-title" title={r.manage}>
      <Notice tone="error" role="alert">
        {action.problem && t.common.changeNotSaved}
      </Notice>
      {bill.paused ? (
        <AddRow
          label={r.row.resumeShort}
          name={r.row.resume(title)}
          Icon={RepeatIcon}
          onClick={() => setSheet('resume')}
        />
      ) : (
        <AddRow
          label={r.row.pauseShort}
          name={r.row.pause(title)}
          Icon={PauseIcon}
          onClick={() => run(() => pauseRecurring(who, bill), r.paused(title))}
        />
      )}
      <AddRow
        ref={deleteRef}
        label={t.common.delete}
        name={r.row.remove(title)}
        Icon={TrashIcon}
        danger
        onClick={() => setSheet('delete')}
      />
      {sheet === 'resume' ? (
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
            onClose={() => setSheet(null)}
          />
        </Suspense>
      ) : null}
      {sheet === 'delete' ? (
        <ConfirmSheet
          title={r.confirmTitle}
          name={title}
          meta={formatAmount(bill.data.amount, bill.data.currency)}
          failed={t.common.changeNotSaved}
          yesIcon={<TrashIcon className="icon" />}
          yes={r.confirmYes}
          closeLabel={t.common.keepIt}
          returnRef={deleteRef}
          onYes={async () => {
            await deleteRecurring(who, bill);
            await done(r.deleted(title));
          }}
          onClose={() => setSheet(null)}
        >
          <p>{r.confirmBody}</p>
        </ConfirmSheet>
      ) : null}
    </Card>
  );
}
