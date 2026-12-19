import '../../styles/activity.css';
import '../../styles/expenses.css';
import { useNavigate, useParams } from '../../app/router';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { deletedItemOf, useGroupActivity } from '../../features/activity';
import { navigateUp } from '../../features/navigation/up';
import { DeletedItem } from './DeletedItem';

/**
 * A deleted expense or payment on its own screen (board DeletedItem, the phone's way in): the
 * kind in the header, then the item read-only. A restore goes back to Activity.
 */
export function DeletedView() {
  const { entityId = '' } = useParams();
  const navigate = useNavigate();
  const d = t.activity.deleted;
  const { model } = useGroupActivity();
  if (model === undefined) return null;
  const type = deletedItemOf(model, entityId)?.type ?? null;
  const title =
    type === null
      ? d.notFoundTitle
      : type === 'expense'
        ? d.kindExpense
        : type === 'settlement'
          ? d.kindPayment
          : d.kindOther;
  return (
    <section aria-labelledby="deleted-title" className="expense-detail">
      <PageHeader title={title} plainTitle backTo="/activity" backLabel={d.back} />
      <DeletedItem entityId={entityId} onRestored={() => navigateUp(navigate, '/activity')} />
    </section>
  );
}
