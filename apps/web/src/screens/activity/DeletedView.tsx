import { revisionsOf, type ExpenseRecord } from '@balance/core';
import { Link, useParams } from 'react-router-dom';
import { t } from '../../i18n';
import { dateInZone } from '../../group/events';
import { useGroupSession } from '../../group/session';
import { formatAmount } from '../../features/expenses/format';
import { memberName } from '../../features/expenses/members';
import { formatWhen, useActivity } from '../../features/activity';
import { entityLabel, entityTypeIn, factLines } from '../../features/activity/lines';

/** Read-only view of the last content of a deleted expense or payment. */
export function DeletedView() {
  const { entityId = '' } = useParams();
  const a = t.activity;
  const d = a.deleted;
  const session = useGroupSession();
  const model = useActivity(session.status === 'ready' ? session.group.group_id : undefined);
  if (model === undefined) return null;

  const last = revisionsOf(model.state, entityId).at(-1);
  const type = entityTypeIn(model.state, entityId);
  if (last === undefined || type === null) {
    return (
      <section aria-labelledby="screen-title">
        <h1 id="screen-title">{d.notFoundTitle}</h1>
        <p>{d.notFoundBody}</p>
        <Link className="button" to="/activity">
          {d.back}
        </Link>
      </section>
    );
  }

  const ctx = { state: model.state, today: dateInZone(model.timeZone) };
  const name = entityLabel(type, last.record, ctx);
  const deleter = model.entries.find((e) => e.eventIds.includes(last.record.lastEventId));
  const kind =
    type === 'expense' ? d.kindExpense : type === 'settlement' ? d.kindPayment : d.kindOther;
  const expense = type === 'expense' ? (last.record as ExpenseRecord) : null;

  return (
    <section aria-labelledby="screen-title" className="activity">
      <div className="screen-top">
        <Link
          className="button button--secondary screen-top__back"
          to="/activity"
          aria-label={d.back}
        >
          {'‹'}
        </Link>
        <h1 id="screen-title">{d.title(name)}</h1>
      </div>
      <p className="activity-deleted__kind">{kind}</p>
      <p className="activity-deleted__note">{d.readOnly}</p>
      {deleter === undefined ? null : (
        <p className="activity-entry__meta">
          {d.deletedBy(deleter.author, formatWhen(deleter.at, model.timeZone))}
        </p>
      )}
      <ul className="activity-entry__lines activity-deleted__lines">
        {factLines(type, last.record, ctx).map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ul>
      {expense === null ? null : (
        <>
          <h2>{d.shares}</h2>
          <ul className="activity-entry__lines">
            {expense.data.shares.map((s) => (
              <li key={s.member_id}>
                {memberName(model.state, s.member_id)}{' '}
                {formatAmount(s.amount, expense.data.currency)}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
