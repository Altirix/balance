import type { ReactNode } from 'react';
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
  /** Accessible name of the back button. Default "Back". */
  backLabel?: string;
  /** Optional trailing control (a button or link). Wraps under the title at large text sizes. */
  action?: ReactNode;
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
  action,
}: PageHeaderProps) {
  return (
    <div className="page-header">
      {backTo === undefined ? null : (
        <Link to={backTo} className="icon-button icon-button--framed" aria-label={backLabel}>
          <ChevronLeftIcon />
        </Link>
      )}
      <h1 id={titleId} className="page-header__title">
        {title}
      </h1>
      {action === undefined || action === null ? null : (
        <div className="page-header__action">{action}</div>
      )}
    </div>
  );
}
