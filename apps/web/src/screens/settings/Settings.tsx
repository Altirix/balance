import { PageHeader } from '../../components/PageHeader';
import { DemoRefusal, useIsDemoGroup } from '../../features/demo';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { ExportSection } from '../export';
import { ImportSection } from '../import';
import { GroupLinkSection, GroupPinSection, LeaveGroupSection } from '../security';
import { DeleteGroup } from './DeleteGroup';
import { GroupCurrency } from './GroupCurrency';
import { ThisDevice } from './ThisDevice';

/**
 * Settings and privacy. Each section is its own component; later units add theirs here. The
 * public demo group (D36) has no PIN, link, import, or delete sections: one line each says why.
 */
export function Settings() {
  const session = useGroupSession();
  const groupId = session.status === 'ready' ? session.group.group_id : null;
  const demo = useIsDemoGroup();
  const r = t.demo.refused;
  return (
    <section aria-labelledby="screen-title" className="stack">
      <PageHeader title={t.common.settingsAndPrivacy} backTo="/more" />
      <ThisDevice />
      {groupId === null ? null : (
        <>
          <GroupCurrency groupId={groupId} />
          {demo ? (
            <DemoRefusal reason={r.security} />
          ) : (
            <>
              <GroupPinSection groupId={groupId} />
              <GroupLinkSection groupId={groupId} />
            </>
          )}
          <ExportSection />
          {demo ? <DemoRefusal reason={r.import} /> : <ImportSection groupId={groupId} />}
          <LeaveGroupSection groupId={groupId} />
          {demo ? <DemoRefusal reason={r.delete} /> : <DeleteGroup groupId={groupId} />}
        </>
      )}
    </section>
  );
}
