import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from '../../app/router';
import { loadState } from '../../group/local';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import type { WhoAreYouState } from '../who-are-you';

const CHANGE_STATE: WhoAreYouState = { change: true };

/** Settings section "This device": who you are in this group, and a way to change it (D02). */
export function ThisDevice() {
  const session = useGroupSession();
  const groupId = session.status === 'ready' ? session.group.group_id : null;
  const memberId = session.status === 'ready' ? session.memberId : null;
  const memberName = useLiveQuery(async () => {
    if (groupId === null || memberId === null) return undefined;
    return (await loadState(groupId)).members[memberId]?.data.name ?? null;
  }, [groupId, memberId]);
  const s = t.screens.settings;

  return (
    <section aria-labelledby="this-device-title" className="stack">
      <h2 id="this-device-title">{t.common.thisDevice}</h2>
      {session.status === 'ready' && memberName !== undefined ? (
        <>
          <p>{memberName === null ? s.unknownMember : s.youAre(memberName, session.group.name)}</p>
          <p className="field__hint">{s.changeHint}</p>
          <p>
            <Link className="button button--secondary" to="/who" state={CHANGE_STATE}>
              {t.common.change}
            </Link>
          </p>
        </>
      ) : null}
    </section>
  );
}
