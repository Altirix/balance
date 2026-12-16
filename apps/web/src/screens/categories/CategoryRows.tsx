import type { ReactNode } from 'react';
import { Link } from '../../app/router';
import { ChevronRightIcon } from '../../components/icons';

/*
 * The parts of the category pages (gap 97, boards Categories, CategoryDetail): an eyebrow, a
 * white card of rows, and a row with a lead, a name, a mono meta line and a chevron when it opens
 * something.
 */

export function Eyebrow({ id, children }: { id: string; children: ReactNode }) {
  return (
    <h2 id={id} className="cat-page__eyebrow">
      {children}
    </h2>
  );
}

export function RowCard({ labelledBy, children }: { labelledBy: string; children: ReactNode }) {
  return (
    <ul className="cat-page__card" aria-labelledby={labelledBy}>
      {children}
    </ul>
  );
}

interface RowProps {
  lead?: ReactNode;
  name: string;
  meta: string | null;
}

function RowText({ name, meta }: RowProps) {
  return (
    <span className="cat-page__text">
      <span className="cat-page__name">{name}</span>
      {meta === null ? null : <span className="cat-page__meta">{meta}</span>}
    </span>
  );
}

const chevron = <ChevronRightIcon className="cat-page__chevron" />;

/** A row that opens a page. */
export function LinkRow({ to, ...row }: RowProps & { to: string }) {
  return (
    <li>
      <Link to={to} className="cat-page__row cat-page__row--link">
        {row.lead}
        <RowText {...row} />
        {chevron}
      </Link>
    </li>
  );
}

/** A row that opens a sheet. */
export function ButtonRow({ onClick, ...row }: RowProps & { onClick: () => void }) {
  return (
    <li>
      <button type="button" className="cat-page__row cat-page__row--link" onClick={onClick}>
        {row.lead}
        <RowText {...row} />
        {chevron}
      </button>
    </li>
  );
}

/** A row that opens nothing (a built-in sub-category). */
export function PlainRow(row: RowProps) {
  return (
    <li>
      <p className="cat-page__row">
        {row.lead}
        <RowText {...row} />
      </p>
    </li>
  );
}
