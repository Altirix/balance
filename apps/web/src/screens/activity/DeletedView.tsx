import '../../styles/activity.css';
import { memberTones } from '../../group/local';
import '../../styles/expenses.css';
import '../../styles/form-actions.css';
import { useState } from 'react';
import { revisionsOf, type ExpenseRecord } from '@balance/core';
import { Link, useNavigate, useParams } from '../../app/router';
import { PageHeader } from '../../components/PageHeader';
import { UndoIcon } from '../../components/icons';
import { t } from '../../i18n';
import { dateInZone } from '../../group/events';
import { useGroupSession } from '../../group/session';
import type { Who } from '../../group/queue';
import { formatWithBase } from '../../features/currency/format';
import { memberName } from '../../features/expenses/members';
import { payerNamesOf } from '../../features/expenses/view';
import { formatWhen, useActivity } from '../../features/activity';
import { entityLabel, entityTypeIn, factLines } from '../../features/activity/lines';
import { prepareRollback, type PreparedRollback } from '../../features/activity/rollback';
import { Fields, Hero, Rows } from '../expenses/detail-parts';
import { RollbackDialog } from './UndoDialog';

/**
 * The last content of a deleted expense or payment, read-only (board DeletedItem): the kind in
 * the header, a note of who deleted it and when, the item as Expense detail draws it with its
 * title struck through, and Restore in the footer while the delete can still be undone.
 */
export function DeletedView() {
  const { entityId = '' } = useParams();
  const navigate = useNavigate();
  const d = t.activity.deleted;
  const session = useGroupSession();
  const who: Who | null =
    session.status === 'ready'
      ? { groupId: session.group.group_id, memberId: session.memberId }
      : null;
  const model = useActivity(who?.groupId, who?.memberId);
  const [restoring, setRestoring] = useState<PreparedRollback | null>(null);
  if (model === undefined) return null;

  const last = revisionsOf(model.state, entityId).at(-1);
  const type = entityTypeIn(model.state, entityId);
  if (last === undefined || type === null) {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={d.notFoundTitle} />
        <p>{d.notFoundBody}</p>
        <Link className="button" to="/activity">
          {d.back}
        </Link>
      </section>
    );
  }

  const today = dateInZone(model.timeZone);
  const ctx = { state: model.state, today };
  const deleter = model.entries.find((e) => e.eventIds.includes(last.record.lastEventId));
  const kind =
    type === 'expense' ? d.kindExpense : type === 'settlement' ? d.kindPayment : d.kindOther;
  const expense = type === 'expense' ? (last.record as ExpenseRecord) : null;
  const undo = deleter?.undo?.kind === 'available' ? deleter.undo : null;

  function restore() {
    if (undo === null || model === undefined) return;
    setRestoring(prepareRollback(model.state, undo.target, model.timeZone, undo.versionAt));
  }

  return (
    <section aria-labelledby="deleted-title" className="expense-detail">
      <PageHeader title={kind} plainTitle backTo="/activity" backLabel={d.back} />
      <div className="notice deleted-item__note" role="status">
        <p>{d.readOnly}</p>
        {deleter === undefined ? null : (
          <p className="deleted-item__by">
            {d.deletedBy(deleter.author, formatWhen(deleter.at, model.timeZone))}
          </p>
        )}
      </div>
      {expense === null ? (
        <>
          <h1 id="deleted-title" className="deleted-item__title">
            {entityLabel(type, last.record, ctx)}
          </h1>
          <ul className="activity-entry__lines">
            {factLines(type, last.record, ctx).map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </>
      ) : (
        <DeletedExpense record={expense} model={model} memberId={who?.memberId} today={today} />
      )}
      {undo === null ? null : (
        <div className="form-actions detail-actions">
          <button type="button" className="button button--block" onClick={restore}>
            <UndoIcon className="icon" />
            {type === 'expense' ? d.restoreExpense : d.restorePayment}
          </button>
        </div>
      )}
      {who !== null && restoring !== null ? (
        <RollbackDialog
          prepared={restoring}
          who={who}
          confirmLabel={type === 'expense' ? d.restoreExpense : d.restorePayment}
          onDone={() => void navigate('/activity')}
          onCancel={() => setRestoring(null)}
        />
      ) : null}
    </section>
  );
}

/** The deleted expense as Expense detail shows it: hero, fields and shares. */
function DeletedExpense(props: {
  record: ExpenseRecord;
  model: NonNullable<ReturnType<typeof useActivity>>;
  memberId: string | undefined;
  today: string;
}) {
  const { record, model, memberId, today } = props;
  const { state } = model;
  const { data } = record;
  const base = state.group?.data.base_currency ?? data.currency;
  const both = (n: number, baseN: number) => formatWithBase(n, data.currency, baseN, base);
  const shares = data.shares.map((line) => {
    const name = memberName(state, line.member_id);
    const who = line.member_id === memberId ? t.expenses.detail.you(name) : name;
    return { id: line.member_id, name, who, amount: both(line.amount, line.base_amount) };
  });
  return (
    <>
      <Hero record={record} refunded={null} both={both} foreign={data.currency !== base} deleted />
      <Fields
        state={state}
        record={record}
        original={undefined}
        base={base}
        payerNames={payerNamesOf(state, data.payers)}
        today={today}
        noSplit
      />
      <Rows title={t.common.shares} rows={shares} tones={memberTones(state)} />
    </>
  );
}
