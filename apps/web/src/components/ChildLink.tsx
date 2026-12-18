import { useContext, type ReactNode } from 'react';
import { Link, useLocation } from '../app/router';
import { panelOf } from '../features/layout/panels';
import { originState } from '../features/navigation/up';
import { InPanel } from './HeaderSlot';

interface ChildLinkProps {
  to: string;
  className?: string;
  /** Optional `data-direction` for rows coloured by the sign of an amount. */
  direction?: string;
  /** Accessible name, for a link that shows only an icon. */
  'aria-label'?: string;
  /** The screen it opens is open beside this one (a desktop panel): `aria-current="page"`. */
  current?: boolean;
  children: ReactNode;
}

/**
 * A link to a screen whose Back should return here (features/navigation/up.ts): it passes this
 * screen as the origin. Use it where the child's fixed parent is another screen, for example
 * "Add expense" from the group home.
 */
export function ChildLink({
  to,
  className,
  direction,
  children,
  'aria-label': label,
  current = false,
}: ChildLinkProps) {
  const location = useLocation();
  // A link on the page behind an open panel (the More list beside Members): that page is the
  // origin, not the panel it replaces, so × on the new panel closes it.
  const behind = useContext(InPanel) ? undefined : panelOf(location.pathname)?.behind;
  const origin = behind === undefined ? location : { pathname: behind, search: '', state: null };
  return (
    <Link
      to={to}
      className={className}
      aria-label={label}
      aria-current={current ? 'page' : undefined}
      state={originState(origin)}
      {...(direction === undefined ? {} : { 'data-direction': direction })}
    >
      {children}
    </Link>
  );
}
