import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { previousPath } from '../features/navigation/up';

interface UpLinkProps {
  /** The parent screen. */
  to: string;
  className?: string;
  children: ReactNode;
}

/**
 * A visible link back up to the parent ("Done" on a child screen). It follows the Back rule of
 * features/navigation/up.ts: a pop when the parent is the entry below, else a replace.
 */
export function UpLink({ to, className, children }: UpLinkProps) {
  const navigate = useNavigate();
  return (
    <Link
      to={to}
      replace
      className={className}
      onClick={(event) => {
        if (previousPath() !== to) return;
        event.preventDefault();
        void navigate(-1);
      }}
    >
      {children}
    </Link>
  );
}
