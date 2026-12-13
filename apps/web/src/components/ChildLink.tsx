import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { originState } from '../features/navigation/up';

interface ChildLinkProps {
  to: string;
  className?: string;
  /** Optional `data-direction` for rows coloured by the sign of an amount. */
  direction?: string;
  children: ReactNode;
}

/**
 * A link to a screen whose Back should return here (features/navigation/up.ts): it passes this
 * screen as the origin. Use it where the child's fixed parent is another screen, for example
 * "Add expense" from the group home.
 */
export function ChildLink({ to, className, direction, children }: ChildLinkProps) {
  const location = useLocation();
  return (
    <Link
      to={to}
      className={className}
      state={originState(location)}
      {...(direction === undefined ? {} : { 'data-direction': direction })}
    >
      {children}
    </Link>
  );
}
