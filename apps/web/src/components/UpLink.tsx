import type { ReactNode } from 'react';
import { Link, useNavigate } from '../app/router';
import { previousPath } from '../features/navigation/up';

interface UpLinkProps {
  /** The parent screen. */
  to: string;
  className?: string;
  /** Accessible name, for a link that shows only an icon. */
  label?: string;
  children: ReactNode;
}

/**
 * A visible link back up to the parent ("Done" on a child screen). It follows the Back rule of
 * features/navigation/up.ts: a pop when the parent is the entry below, else a replace.
 */
export function UpLink({ to, className, label, children }: UpLinkProps) {
  const navigate = useNavigate();
  return (
    <Link
      to={to}
      replace
      className={className}
      aria-label={label}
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
