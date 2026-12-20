import { useGroupSession } from '../../group/session';
import { useTask } from '../../components/useTask';
import { t } from '../../i18n';
import { formatDateLong } from '../../group/format';
import { keepGroup, usePlannedDeletion } from './planned-date';
import { FieldError } from '../../components/Notice';

const s = t.groupDelete.retention;

/** The inactive group warning (O3), with "Keep group", while the server reports a date. */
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
      <p className="update-banner__text">{s.body(formatDateLong(date) || date)}</p>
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
