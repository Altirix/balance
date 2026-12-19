import { Suspense, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { partOnUse } from './lazy';
import { screenRoot } from './screen-move';
import { matchPath, NavLink, Outlet, useLocation } from './router';
import { useGroupSession } from '../group/session';
import { useRecordTrail } from './up';
import { t } from '../i18n';
import { BottomNav, HeaderTabs } from '../components/BottomNav';
import { BrandMark } from '../components/BrandMark';
import { SyncPill } from '../components/SyncPill';
import { DemoNotice } from '../features/demo/DemoNotice';
import { DropFiles } from '../features/data-file/DropFiles';
import { RetentionBanner } from '../features/retention/RetentionBanner';
import { UpdateBanner } from '../components/UpdateBanner';
import {
  HeaderSlotProvider,
  SideSlotProvider,
  useHeaderSlotState,
  useSideSlotState,
} from '../components/HeaderSlot';
import { useWide } from '../features/layout/wide';
import { panelOf, SCAN_PANEL } from './panels';
import { setScanWhole, useScanWhole } from '../features/layout/scan-panel';
import '../styles/desktop.css';

// A screen opened as a panel on a wide window, with the screen it belongs to; loads only there.
const DeskPanel = partOnUse(() => import('../components/DeskPanel'));

/** Path of "Who are you", the one entry screen that belongs to a group. */
const WHO_PATH = '/who';

/**
 * Screens that open as full-screen sheets: no tab bar, and the main action pinned in a footer
 * with a one-line summary (`.form-actions`). Back or the action closes them.
 */
const SHEET_PATHS = [
  '/group/add',
  '/group/scan',
  '/expenses/:expenseId',
  '/expenses/:expenseId/edit',
  '/group/settle',
  '/activity/deleted/:entityId',
] as const;

export function isSheetPath(pathname: string): boolean {
  return SHEET_PATHS.some((pattern) => matchPath(pattern, pathname) !== null);
}

interface AppShellProps {
  /** Show the five-tab bottom navigation (group screens). */
  withNav: boolean;
  /**
   * The sync notices of the group, first in the banners. The routes pass them in: they read the
   * sync engine and the database, which a shared component never loads itself.
   */
  notices: ReactNode;
}

/**
 * Shared layout: skip link, header with sync pill, main landmark, optional bottom nav.
 * One content column: the header row, the banners and the main content share the same width
 * and left edge (`.app-column`). Entry screens (no group yet) get the brand as a home link and a
 * soft backdrop; group screens show the mark beside the group name.
 */
export function AppShell({ withNav, notices }: AppShellProps) {
  const { pathname } = useLocation();
  const first = useRef(true);
  const session = useGroupSession();
  const wideWindow = useWide();
  // On a wide window some sheets open as a panel beside the screen they belong to.
  const onScan = pathname === SCAN_PANEL;
  const scanWhole = useScanWhole() && onScan;
  const panel = wideWindow && withNav && !scanWhole ? panelOf(pathname) : null;
  // A scan that ended (saved, left) starts in the panel next time.
  useEffect(() => {
    if (!onScan) setScanWhole(false);
  }, [onScan]);
  const sheet = withNav && isSheetPath(pathname) && panel === null;
  // The history trail that Back uses to tell "pop" from "replace" (features/navigation/up.ts).
  useRecordTrail();
  // Fetch the panel code once the window is wide, so a panel opens without a blank frame.
  useEffect(() => {
    if (wideWindow) void DeskPanel.preload();
  }, [wideWindow]);
  const header = useHeaderSlotState();
  const side = useSideSlotState();
  // A wide window shows the desktop boards: the tabs in the header pill, a side column.
  const wide = wideWindow && withNav && !sheet;
  const who = pathname === WHO_PATH;
  // Group screens and "Who are you" show the group name; entry screens show the app name and no
  // sync pill. A screen that draws its own bar (ScreenBar) replaces this default.
  const groupName =
    (withNav || who) && (session.status === 'ready' || session.status === 'no-member')
      ? session.group.name
      : null;

  // Move focus to the content on route change so screen readers start at the new screen.
  // Without preventScroll the browser lines main's top up with the window's, so a long screen
  // opened part-way down, its top under the header (by however tall the banners above are).
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    screenRoot.current?.focus({ preventScroll: true });
  }, [pathname]);

  useKeepPageScroll(wide ? (panel?.behind ?? pathname) : null, pathname);

  return (
    <HeaderSlotProvider slot={header.slot}>
      <SideSlotProvider slot={side.slot}>
        <div className={shellClass(withNav, sheet, wide)}>
          <a className="skip-link" href="#main">
            {t.app.skipToContent}
          </a>
          <header className="app-header">
            <div className="app-header__inner app-column">
              {/* Wide: the group name always leads; the screen's bar follows as "/ title". */}
              {wide || !header.claimed ? <DefaultBar groupName={groupName} dot={!who} /> : null}
              <div className="screen-bar" ref={header.setTarget} hidden={!header.claimed} />
              {wide ? <HeaderTabs /> : null}
              {withNav ? <SyncPill /> : null}
            </div>
          </header>
          {/* Banners sit in the page flow above the content, so they never cover an action. */}
          <div className="app-notices app-column">
            {notices}
            <UpdateBanner />
            {/* "Who are you" is the first screen of a group too. */}
            {withNav || pathname === WHO_PATH ? <DemoNotice /> : null}
            {withNav ? <RetentionBanner /> : null}
          </div>
          <main
            id="main"
            className={withNav ? 'app-main app-column' : 'app-main app-main--bare app-column'}
            ref={screenRoot}
            tabIndex={-1}
          >
            {!wide ? (
              <Outlet />
            ) : panel !== null ? (
              <Suspense fallback={null}>
                <DeskPanel panel={panel} />
              </Suspense>
            ) : (
              <div className="app-desk">
                <div className="app-desk__main">
                  <Outlet />
                </div>
                <aside className="app-side" ref={side.setTarget} hidden={!side.claimed} />
              </div>
            )}
          </main>
          {withNav && !sheet && !wide ? <BottomNav /> : null}
          {/* A backup or a CSV dropped on a group's screens opens the restore or the import. */}
          <DropFiles enabled={withNav} />
        </div>
      </SideSlotProvider>
    </HeaderSlotProvider>
  );
}

/**
 * On a wide window a panel opens over the page it belongs to (features/layout/panels.ts), and that
 * page is drawn again under it. Opening, switching or closing the panel keeps the window where it
 * was, so a tap on the tenth expense does not send the list back to its top. `page` is the page
 * under the panel (null on a phone); the scroll is put back when it stays the same.
 */
function useKeepPageScroll(page: string | null, pathname: string) {
  const lastY = useRef(0);
  const lastPage = useRef(page);
  useEffect(() => {
    const onScroll = () => {
      lastY.current = window.scrollY;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useLayoutEffect(() => {
    const same = page !== null && page === lastPage.current;
    lastPage.current = page;
    if (!same) return;
    // The page under the panel is drawn again, and may be short for a frame or two while its
    // parts load: put the scroll back once it is tall enough, then stop.
    const target = lastY.current;
    const put = () => {
      if (window.scrollY !== target) window.scrollTo(0, target);
      return window.scrollY === target;
    };
    if (put()) return;
    const grown = new ResizeObserver(() => {
      if (put()) grown.disconnect();
    });
    grown.observe(document.body);
    const stop = setTimeout(() => grown.disconnect(), 1000);
    return () => {
      grown.disconnect();
      clearTimeout(stop);
    };
  }, [page, pathname]);
}

/** The shell's look: entry screens, full-screen sheets, the desktop shell, or the phone shell. */
function shellClass(withNav: boolean, sheet: boolean, wide: boolean): string {
  if (!withNav) return 'app-shell app-shell--entry';
  if (sheet) return 'app-shell app-shell--sheet';
  return wide ? 'app-shell app-shell--wide' : 'app-shell';
}

/**
 * The header when the screen draws no bar of its own: the brand (a home link) on entry screens,
 * else the group name, after an accent dot on group screens (boards Main, Join).
 */
function DefaultBar({ groupName, dot }: { groupName: string | null; dot: boolean }) {
  if (groupName === null)
    return (
      <NavLink to="/" end className="app-brand">
        <BrandMark className="app-brand__mark" />
        <span className="app-brand__name">{t.common.balance}</span>
      </NavLink>
    );
  return (
    <p className="app-brand">
      {dot ? <span className="group-dot" aria-hidden="true" /> : null}
      <span className="app-brand__name">{groupName}</span>
    </p>
  );
}
