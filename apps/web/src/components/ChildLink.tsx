import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { originState } from '../features/navigation/up';

interface ChildLinkProps {
  to: string;
  className?: string;
  children: ReactNode;
}

/**
 * A link to a screen whose Back should return here (features/navigation/up.ts): it passes this
 * screen as the origin. Use it where the child's fixed parent is another screen, for example
 * "Add expense" from the group home.
 */
export function ChildLink({ to, className, children }: ChildLinkProps) {
  const location = useLocation();
  return (
    <Link to={to} className={className} state={originState(location)}>
      {children}
    </Link>
  );
}
