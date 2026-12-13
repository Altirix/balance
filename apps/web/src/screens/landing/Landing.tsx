import { IMPORT_PATH } from '../../features/export/constants';
import { useDemoAvailable, useGroupCreationClosed } from '../../features/instance';
import { useWide } from '../../features/layout/wide';
import { BrandMark } from '../../components/BrandMark';
import { ChildLink } from '../../components/ChildLink';
import { ScreenBar } from '../../components/HeaderSlot';
import { ThemeToggle } from '../../components/ThemeToggle';
import { t } from '../../i18n';
import { useDeviceGroups } from './device-groups';
import { FirstVisit } from './FirstVisit';
import { GroupList } from './GroupList';
import '../../styles/landing.css';

const s = t.screens.landing;

/**
 * Start screen. A device without groups gets the first visit (boards Landing, LandingDesktop):
 * what the app does, "Create group", "Try the demo" and restore. A device with groups gets them
 * as a list (boards LandingReturning, LandingDesktopReturning). The header pill holds the brand
 * and the theme toggle; on desktop "Restore from a file" moves into it.
 *
 * On a server where only the operator creates groups (D36), "Create group" and restore give way
 * to the operator note, as before the redesign: no board draws that case yet.
 */
export function Landing() {
  const groups = useDeviceGroups();
  const wide = useWide();
  const closed = useGroupCreationClosed();
  const demo = useDemoAvailable();
  if (groups === undefined) return null;
  const restore = closed ? null : (
    <ChildLink className={wide ? 'landing-bar__restore' : 'landing__restore'} to={IMPORT_PATH}>
      {t.splitwise.landing.restore}
    </ChildLink>
  );
  return (
    <div className={wide ? 'landing landing--wide' : 'landing'}>
      <ScreenBar>
        <p className="app-brand landing-bar__brand">
          <BrandMark className="app-brand__mark" />
          <span className="app-brand__name">{t.app.name}</span>
        </p>
        {wide ? restore : null}
        <ThemeToggle />
      </ScreenBar>
      {groups.length > 0 ? (
        <GroupList groups={groups} closed={closed} wide={wide} />
      ) : (
        <FirstVisit closed={closed} demo={demo} wide={wide} />
      )}
      {wide ? null : restore}
      <p className="landing__hint">{s.openLinkHint}</p>
    </div>
  );
}
