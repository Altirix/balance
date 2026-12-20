import '../../styles/activity.css';
import '../../styles/expenses.css';
import '../../styles/form-actions.css';
import { use, useState, type ReactNode } from 'react';
import type { ExpenseRecord } from '@balance/core';
import { Link, useNavigate, useParams } from '../../app/router';
import { TitleLevel } from '../../components/AmountHero';
import { UndoIcon } from '../../components/icons';
import { PageHeader } from '../../components/PageHeader';
import {
  deletedItemOf,
  formatWhen,
  planRestore,
  useGroupActivity,
  type ActivityModel,
} from '../../features/activity';
import { keyedLines } from '../../features/activity/lines';
import type { PreparedRollback } from '../../features/activity/rollback';
import { formatWithBase } from '../../components/money';
import { memberName } from '../../features/expenses/data';
import { payerNamesOf } from '../../features/expenses/list';
import { navigateUp } from '../../app/up';
import { t } from '../../i18n';
import { Fields, Hero, Rows } from '../expenses/detail-parts';
import { NotFound } from '../RecordPage';
import { RollbackDialog } from './UndoDialog';

const d = t.activity.deleted;

/**
 * A deleted expense or payment on its own screen (board DeletedItem, the phone's way in): the
 * kind in the header, then the item read-only. A restore goes back to Activity.
 */
export function DeletedView() {
  const { entityId = '' } = useParams();
  const navigate = useNavigate();
  const { model } = useGroupActivity();
  if (model === undefined) return null;
  const type = deletedItemOf(model, entityId)?.type;
  if (type === undefined) {
    const back = { to: '/activity', label: d.back };
    return <NotFound title={d.notFoundTitle} body={d.notFoundBody} back={back} />;
  }
  const title =
    type === 'expense' ? d.kindExpense : type === 'settlement' ? d.kindPayment : d.kindOther;
  return (
    <section aria-labelledby="deleted-title" className="expense-detail">
      <PageHeader title={title} plainTitle backTo="/activity" backLabel={d.back} />
      <DeletedItem entityId={entityId} onRestored={() => navigateUp(navigate, '/activity')} />
    </section>
  );
}

/**
 * The last content of a deleted item, read-only (board DeletedItem): who deleted it and when, the
 * item (an expense as Expense detail draws it, title struck through), then `children`, and
 * Restore while the delete can still be undone. The Activity change card of a wide window shows
 * it too.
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
  const { deleter, expense } = item;
  const Title = level === 2 ? 'h2' : 'h1';
  const restoreLabel = item.type === 'expense' ? d.restoreExpense : d.restorePayment;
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
        <DeletedExpense record={expense} model={model} memberId={who?.memberId} item={item} />
      )}
      {children}
      {item.restore === null ? null : (
        <div className="form-actions form-actions--end">
          <button
            type="button"
            className="button button--block"
            onClick={() => setRestoring(planRestore(model, item))}
          >
            <UndoIcon className="icon" />
            {restoreLabel}
          </button>
        </div>
      )}
      {who !== null && restoring !== null ? (
        <RollbackDialog
          prepared={restoring}
          who={who}
          confirmLabel={restoreLabel}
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
  item: { today: string; tones: ReadonlyMap<string, number> };
}) {
  const { record, memberId } = props;
  const { state } = props.model;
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
        today={props.item.today}
        noSplit
      />
      <Rows title={t.common.shares} rows={shares} tones={props.item.tones} />
    </>
  );
}
