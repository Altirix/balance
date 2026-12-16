import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { ExportSection } from '../export';
import { ImportSection } from '../import';
import { GroupLinkSection, GroupPinSection, LeaveGroupSection } from '../security';
import { DeleteGroup } from './DeleteGroup';
import { GroupCurrency } from './GroupCurrency';
import { ThisDevice } from './ThisDevice';

/** Settings and privacy. Each section is its own component; later units add theirs here. */
export function Settings() {
  const session = useGroupSession();
  const groupId = session.status === 'ready' ? session.group.group_id : null;
  return (
    <section aria-labelledby="screen-title" className="stack">
      <h1 id="screen-title">{t.screens.settings.title}</h1>
      <ThisDevice />
      {groupId === null ? null : (
        <>
          <GroupCurrency groupId={groupId} />
          <GroupPinSection groupId={groupId} />
          <GroupLinkSection groupId={groupId} />
          <ExportSection />
          <ImportSection groupId={groupId} />
          <LeaveGroupSection groupId={groupId} />
          <DeleteGroup groupId={groupId} />
        </>
      )}
    </section>
  );
}
