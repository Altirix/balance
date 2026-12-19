import '../../styles/activity.css';
import '../../styles/expenses.css';
import '../../styles/form-actions.css';
import { use, useState, type ReactNode } from 'react';
import { TitleLevel } from '../../components/AmountHero';
import type { ExpenseRecord } from '@balance/core';
import { Link } from '../../app/router';
import { UndoIcon } from '../../components/icons';
import { t } from '../../i18n';
import { formatWithBase } from '../../features/currency/format';
import { memberName } from '../../features/expenses/members';
import { payerNamesOf } from '../../features/expenses/view';
import {
  deletedItemOf,
  formatWhen,
  planRestore,
  useGroupActivity,
  type ActivityModel,
} from '../../features/activity';
import { keyedLines } from '../../features/activity/lines';
import type { PreparedRollback } from '../../features/activity/rollback';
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
  const { who, model } = useGroupActivity();
  const [restoring, setRestoring] = useState<PreparedRollback | null>(null);
  const level = use(TitleLevel);
  if (model === undefined) return null;

  const item = deletedItemOf(model, entityId);
  if (item === null) {
    return (
      <>
        <p>{d.notFoundBody}</p>
        <Link className="button" to="/activity">
          {d.back}
        </Link>
      </>
    );
  }

  const { type, deleter, expense } = item;
  const Title = level === 2 ? 'h2' : 'h1';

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
            {item.label}
          </Title>
          <ul className="activity-entry__lines">
            {keyedLines(item.facts).map((line) => (
              <li key={line.key}>{line.text}</li>
            ))}
          </ul>
        </>
      ) : (
        <DeletedExpense
          record={expense}
          model={model}
          memberId={who?.memberId}
          today={item.today}
          tones={item.tones}
        />
      )}
      {children}
      {item.restore === null ? null : (
        <div className="form-actions detail-actions">
          <button
            type="button"
            className="button button--block"
            onClick={() => setRestoring(planRestore(model, item))}
          >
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
  model: ActivityModel;
  memberId: string | undefined;
  today: string;
  tones: ReadonlyMap<string, number>;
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
      <Rows title={t.common.shares} rows={shares} tones={props.tones} />
    </>
  );
}
