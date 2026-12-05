import { useNavigate } from 'react-router-dom';
import { dismissDeletedNotice } from '../../group/deleted';
import { t } from '../../i18n';

const s = t.groupDelete.deleted;

/**
 * "This group was deleted" (D27, O3). Shown once after this device deleted the group, or after
 * any call answered 410 `group_deleted`. The group and its data are already gone from the device.
 */
export function GroupDeleted() {
  const navigate = useNavigate();
  async function done() {
    await dismissDeletedNotice().catch(() => undefined);
    void navigate('/', { replace: true });
  }
  return (
    <section aria-labelledby="screen-title" className="stack">
      <h1 id="screen-title">{s.title}</h1>
      <p>{s.body}</p>
      <p>
        <button type="button" className="button" onClick={() => void done()}>
          {s.home}
        </button>
      </p>
    </section>
  );
}
