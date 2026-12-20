import type { ReactNode } from 'react';
import { Link, useNavigate } from '../../app/router';
import { previousPath } from '../../app/up';

/** "Done" up to the parent: a pop when it is the entry below, else a replace (app/up.ts). */
export function UpLink({
  to,
  className,
  children,
}: {
  to: string;
  className?: string;
  children: ReactNode;
}) {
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
