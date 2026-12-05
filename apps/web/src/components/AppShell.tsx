import { useEffect, useRef } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { useGroupSession } from '../group/session';
import { t } from '../i18n';
import { BottomNav } from './BottomNav';
import { SyncPill } from './SyncPill';
import { RetentionBanner } from '../features/retention/RetentionBanner';
import { SyncNotices } from '../sync/SyncNotices';
import { UpdateBanner } from './UpdateBanner';

interface AppShellProps {
  /** Show the five-tab bottom navigation (group screens). */
  withNav: boolean;
}

/** Shared layout: skip link, header with sync pill, main landmark, optional bottom nav. */
export function AppShell({ withNav }: AppShellProps) {
  const mainRef = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const first = useRef(true);
  const session = useGroupSession();
  // Group screens show the group name; entry screens show the app name and no sync pill.
  const groupName =
    withNav && (session.status === 'ready' || session.status === 'no-member')
      ? session.group.name
      : null;

  // Move focus to the content on route change so screen readers start at the new screen.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    mainRef.current?.focus();
  }, [pathname]);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        {t.app.skipToContent}
      </a>
      <header className="app-header">
        <div className="app-header__inner">
          <p className="app-header__title">{groupName ?? t.app.name}</p>
          {withNav ? <SyncPill /> : null}
        </div>
      </header>
      {/* Banners sit in the page flow above the content, so they never cover an action. */}
      <SyncNotices />
      <UpdateBanner />
      {withNav ? <RetentionBanner /> : null}
      <main
        id="main"
        className={withNav ? 'app-main' : 'app-main app-main--bare'}
        ref={mainRef}
        tabIndex={-1}
      >
        <Outlet />
      </main>
      {withNav ? <BottomNav /> : null}
    </div>
  );
}
