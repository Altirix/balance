import type { ReactNode } from 'react';
import { Link } from '../../app/router';
import { ChevronRightIcon } from '../../components/icons';

// The parts of the category pages (gap 97): a white card of rows, each with a lead, a name, a mono
// meta line, and a chevron when it opens a page (`to`) or a sheet (`onClick`).

export function RowCard({ labelledBy, children }: { labelledBy: string; children: ReactNode }) {
  return (
    <ul className="plain-list cat-page__rows" aria-labelledby={labelledBy}>
      {children}
    </ul>
  );
}

interface RowProps {
  lead?: ReactNode;
  name: string;
  meta: string | null;
  to?: string;
  onClick?: () => void;
}

export function CatRow({ lead, name, meta, to, onClick }: RowProps) {
  const body = (
    <>
      {lead}
      <span className="cat-page__text">
        <span className="cat-page__name">{name}</span>
        {meta === null ? null : <span className="text-meta cat-page__meta">{meta}</span>}
      </span>
      {to === undefined && onClick === undefined ? null : (
        <ChevronRightIcon className="cat-page__chevron" />
      )}
    </>
  );
  const className = 'cat-page__row cat-page__row--link';
  return (
    <li>
      {to !== undefined ? (
        <Link to={to} className={className}>
          {body}
        </Link>
      ) : onClick !== undefined ? (
        <button type="button" className={className} onClick={onClick}>
          {body}
        </button>
      ) : (
        <p className="cat-page__row">{body}</p>
      )}
    </li>
  );
}
