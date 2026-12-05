import type { ReactNode, Ref } from 'react';
import { Link } from 'react-router-dom';
import { t } from '../i18n';
import { ChevronLeftIcon } from './icons';

interface PageHeaderProps {
  /** The screen title. Drawn as the page's h1. */
  title: ReactNode;
  /** Id of the h1, for `aria-labelledby` on the screen section. Default `screen-title`. */
  titleId?: string;
  /** Route of the screen this one came from. Omit it on a top-level screen: no back button. */
  backTo?: string;
  /** Router state passed with the back link. */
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
  return (
    <div className="page-header">
      {backTo !== undefined ? (
        <Link
          to={backTo}
          state={backState}
          className="icon-button icon-button--framed"
          aria-label={backLabel}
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
