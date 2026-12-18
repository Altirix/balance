import '../../styles/activity.css';
import { memberTones } from '../../group/local';
import '../../styles/expenses.css';
import '../../styles/form-actions.css';
import { use, useState, type ReactNode } from 'react';
import { TitleLevel } from '../../components/AmountHero';
import { revisionsOf, type ExpenseRecord } from '@balance/core';
import { Link } from '../../app/router';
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
 * The last content of a deleted expense or payment, read-only (board DeletedItem): a note of who
 * deleted it and when, the item as Expense detail draws it with its title struck through, then
 * `children`, and Restore while the delete can still be undone. The deleted screen and the
 * Activity change card of a wide window both show it.
 */
export function DeletedItem({
  entityId,
  onRestored,
  children,
}: {
  entityId: string;
  /** After a restore is queued. */
  onRestored: () => void;
  children?: ReactNode;
}) {
  const d = t.activity.deleted;
  const session = useGroupSession();
  const who: Who | null =
    session.status === 'ready'
      ? { groupId: session.group.group_id, memberId: session.memberId }
      : null;
  const model = useActivity(who?.groupId, who?.memberId);
  const [restoring, setRestoring] = useState<PreparedRollback | null>(null);
  const level = use(TitleLevel);
  if (model === undefined) return null;

  const last = revisionsOf(model.state, entityId).at(-1);
  const type = entityTypeIn(model.state, entityId);
  if (last === undefined || type === null) {
    return (
      <>
        <p>{d.notFoundBody}</p>
        <Link className="button" to="/activity">
          {d.back}
        </Link>
      </>
    );
  }

  const today = dateInZone(model.timeZone);
  const ctx = { state: model.state, today };
  const deleter = model.entries.find((e) => e.eventIds.includes(last.record.lastEventId));
  const expense = type === 'expense' ? (last.record as ExpenseRecord) : null;
  const undo = deleter?.undo?.kind === 'available' ? deleter.undo : null;
  const Title = level === 2 ? 'h2' : 'h1';

  function restore() {
    if (undo === null || model === undefined) return;
    setRestoring(prepareRollback(model.state, undo.target, model.timeZone, undo.versionAt));
  }

  return (
    <>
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
          <Title id="deleted-title" className="deleted-item__title">
            {entityLabel(type, last.record, ctx)}
          </Title>
          <ul className="activity-entry__lines">
            {factLines(type, last.record, ctx).map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </>
      ) : (
        <DeletedExpense record={expense} model={model} memberId={who?.memberId} today={today} />
      )}
      {children}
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
          onDone={() => {
            setRestoring(null);
            onRestored();
          }}
          onCancel={() => setRestoring(null)}
        />
      ) : null}
    </>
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
