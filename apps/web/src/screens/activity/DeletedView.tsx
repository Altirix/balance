import '../../styles/activity.css';
import '../../styles/expenses.css';
import { revisionsOf } from '@balance/core';
import { useNavigate, useParams } from '../../app/router';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { useGroupSession } from '../../group/session';
import { useActivity } from '../../features/activity';
import { entityTypeIn } from '../../features/activity/lines';
import { DeletedItem } from './DeletedItem';

/**
 * A deleted expense or payment on its own screen (board DeletedItem, the phone's way in): the
 * kind in the header, then the item read-only. A restore goes back to Activity.
 */
export function DeletedView() {
  const { entityId = '' } = useParams();
  const navigate = useNavigate();
  const d = t.activity.deleted;
  const session = useGroupSession();
  const ready = session.status === 'ready';
  const model = useActivity(
    ready ? session.group.group_id : undefined,
    ready ? session.memberId : undefined,
  );
  if (model === undefined) return null;
  const type = entityTypeIn(model.state, entityId);
  const found = revisionsOf(model.state, entityId).length > 0 && type !== null;
  const title = !found
    ? d.notFoundTitle
    : type === 'expense'
      ? d.kindExpense
      : type === 'settlement'
        ? d.kindPayment
        : d.kindOther;
  return (
    <section aria-labelledby="deleted-title" className="expense-detail">
      <PageHeader title={title} plainTitle backTo="/activity" backLabel={d.back} />
      <DeletedItem entityId={entityId} onRestored={() => void navigate('/activity')} />
    </section>
  );
}
