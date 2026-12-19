import { useGroupSession } from '../../group/session';
import { useTask } from '../layout/task';
import { t } from '../../i18n';
import { formatPlannedDate, keepGroup, usePlannedDeletion } from './planned-date';
import { FieldError } from '../../components/Notice';

const s = t.groupDelete.retention;

/**
 * Non-blocking warning of the inactive group rule (O3): "This group will be deleted on DATE
 * unless someone adds an entry", with "Keep group". Shown only while the server reports a date.
 * It sits in the page flow like the other banners and never covers an action.
 */
export function RetentionBanner() {
  const session = useGroupSession();
  const groupId = session.status === 'ready' ? session.group.group_id : null;
  const { date, clear } = usePlannedDeletion(groupId);
  // keepGroup never throws: false is a refusal, which says so.
  const keeping = useTask<true>(() => true);

  if (groupId === null || date === null) return null;

  const keep = (id: string) =>
    keeping.run(async () => {
      if (!(await keepGroup(id))) return true;
      clear();
    });

  return (
    <div className="update-banner" role="status" aria-label={s.label}>
      <p className="update-banner__text">{s.body(formatPlannedDate(date))}</p>
      <button
        type="button"
        className="button button--secondary"
        disabled={keeping.busy}
        onClick={() => keep(groupId)}
      >
        {keeping.busy ? s.keeping : s.keep}
      </button>
      <FieldError>{keeping.problem && s.failed}</FieldError>
    </div>
  );
}
