import { useContext, type ReactNode, type Ref } from 'react';
import { Link, useLocation, useNavigate } from '../app/router';
import { panelOf } from '../features/layout/panels';
import { upTarget } from '../features/navigation/up';
import { t } from '../i18n';
import { ChevronLeftIcon, CloseIcon } from './icons';
import { GroupsBack } from './GroupsBack';
import { InPanel, ScreenBar } from './HeaderSlot';

interface PageHeaderProps {
  /** The screen title. Drawn as the page's h1. */
  title: ReactNode;
  /** Id of the h1, for `aria-labelledby` on the screen section. Default `screen-title`. */
  titleId?: string;
  /**
   * The fixed parent of this screen. Omit it on a top-level screen: no back button. Back is "up"
   * (features/navigation/up.ts): to the origin a link passed, else to this parent; it pops the
   * history when the parent is the entry below, and replaces this entry otherwise.
   */
  backTo?: string;
  /** Router state given to the parent when Back has to open it again (not a pop). */
  backState?: unknown;
  /** For a view that is not a route: a back button that calls this instead of a link. */
  onBack?: () => void;
  /**
   * `onBack` goes to another step of this screen, not away from it: in a desktop panel it keeps
   * the back arrow, as the panel stays open.
   */
  backWithin?: boolean;
  /** A top-level group tab: Back goes up to the group list (`GroupsBack`). */
  groupsBack?: boolean;
  /** Accessible name of the back button. Default "Back". */
  backLabel?: string;
  /** Optional trailing control (a button or link). Wraps under the title at large text sizes. */
  action?: ReactNode;
  /** Makes the h1 focusable by script (tabIndex -1) so a screen can move focus to it. */
  titleFocusable?: boolean;
  titleRef?: Ref<HTMLHeadingElement>;
  /**
   * The pill shows a kind ("Expense") and the screen draws its own h1 below (board
   * ExpenseDetail): the pill title is then plain text, not a heading.
   */
  plainTitle?: boolean;
}

/**
 * Header of a screen, drawn in the header pill (`ScreenBar`): a 44px back button, the title as
 * h1 in Maple Mono 16, and an optional trailing action. A long title ends in an ellipsis.
 */
export function PageHeader({
  title,
  titleId = 'screen-title',
  backTo,
  backLabel = t.common.back,
  backState,
  onBack,
  backWithin = false,
  groupsBack = false,
  action,
  titleFocusable = false,
  titleRef,
  plainTitle = false,
}: PageHeaderProps) {
  // In a desktop panel Back closes it: × and "Close" (components/DeskPanel.tsx). Back to a page
  // that opens in the panel too (More's Categories from a category) stays an arrow.
  const inPanel = useContext(InPanel);
  const closes =
    inPanel && (backTo !== undefined ? panelOf(backTo.split('?')[0] ?? '') === null : !backWithin);
  const label = closes ? t.common.close : backLabel;
  const icon = closes ? <CloseIcon /> : <ChevronLeftIcon />;
  return (
    <ScreenBar>
      {backTo !== undefined ? (
        <BackLink to={backTo} state={backState} label={label} icon={icon} />
      ) : onBack !== undefined ? (
        <button
          type="button"
          className="icon-button icon-button--framed screen-bar__back"
          aria-label={label}
          onClick={onBack}
        >
          {icon}
        </button>
      ) : groupsBack && !inPanel ? (
        <GroupsBack />
      ) : null}
      {plainTitle ? (
        <p className="page-header__title">{title}</p>
      ) : (
        <h1
          id={titleId}
          className="page-header__title"
          ref={titleRef}
          tabIndex={titleFocusable || titleRef !== undefined ? -1 : undefined}
        >
          {title}
        </h1>
      )}
      {action === undefined || action === null ? null : (
        <div className="page-header__action">{action}</div>
      )}
    </ScreenBar>
  );
}

/**
 * The back arrow of a screen with a parent route. Back is "up" (features/navigation/up.ts): to
 * the origin a link passed, else to the parent; a pop when that is the entry below, else a
 * replace. Router hooks live here, so a header with `onBack` also renders outside a router.
 */
function BackLink({
  to,
  state,
  label,
  icon,
}: {
  to: string;
  state: unknown;
  label: string;
  icon: ReactNode;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const up = upTarget(location.state, to, state);
  return (
    <Link
      to={up.to}
      state={up.state}
      replace
      className="icon-button icon-button--framed screen-bar__back"
      aria-label={label}
      onClick={(event) => {
        // Read again at the tap: the trail may have moved since this header was drawn.
        if (!upTarget(location.state, to, state).pop) return;
        event.preventDefault();
        void navigate(-1);
      }}
    >
      {icon}
    </Link>
  );
}
