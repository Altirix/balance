import type { ReactNode, Ref } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { upTarget } from '../features/navigation/up';
import { t } from '../i18n';
import { ChevronLeftIcon } from './icons';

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
  /** Accessible name of the back button. Default "Back". */
  backLabel?: string;
  /** Optional trailing control (a button or link). Wraps under the title at large text sizes. */
  action?: ReactNode;
  /** Makes the h1 focusable by script (tabIndex -1) so a screen can move focus to it. */
  titleFocusable?: boolean;
  titleRef?: Ref<HTMLHeadingElement>;
}

/**
 * Header of a screen: a 44px icon back button, the title as h1, and an optional trailing action.
 * The row wraps under large text, and a long title breaks inside the word instead of overflowing.
 */
export function PageHeader({
  title,
  titleId = 'screen-title',
  backTo,
  backLabel = t.header.back,
  backState,
  onBack,
  action,
  titleFocusable = false,
  titleRef,
}: PageHeaderProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const up = backTo === undefined ? null : upTarget(location.state, backTo, backState);
  return (
    <div className="page-header">
      {up !== null ? (
        <Link
          to={up.to}
          state={up.state}
          replace
          className="icon-button icon-button--framed"
          aria-label={backLabel}
          onClick={(event) => {
            // Read again at the tap: the trail may have moved since this header was drawn.
            if (backTo === undefined || !upTarget(location.state, backTo, backState).pop) return;
            event.preventDefault();
            void navigate(-1);
          }}
        >
          <ChevronLeftIcon />
        </Link>
      ) : onBack !== undefined ? (
        <button
          type="button"
          className="icon-button icon-button--framed"
          aria-label={backLabel}
          onClick={onBack}
        >
          <ChevronLeftIcon />
        </button>
      ) : null}
      <h1
        id={titleId}
        className="page-header__title"
        ref={titleRef}
        tabIndex={titleFocusable || titleRef !== undefined ? -1 : undefined}
      >
        {title}
      </h1>
      {action === undefined || action === null ? null : (
        <div className="page-header__action">{action}</div>
      )}
    </div>
  );
}
