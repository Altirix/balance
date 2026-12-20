import type { ReactNode } from 'react';
import { ChevronRightIcon } from './icons';
import '../styles/reach-row.css';
import '../styles/person-row.css';

interface PersonRowProps {
  /** The avatar. */
  lead: ReactNode;
  name: ReactNode;
  sub?: ReactNode;
  /** A short tag at the end, such as "This device". */
  tag?: string;
  /** The end chevron. Default: shown unless there is a tag. */
  chevron?: boolean;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}

/**
 * One person in a plain list (boards Join, Members): avatar, name, a line under it, and a tag or
 * chevron. Put rows in a List, PlainRows or `.plain-list`; an action there is an AddRow.
 */
export function PersonRow({ lead, name, sub, tag, chevron, ...action }: PersonRowProps) {
  return (
    <button
      type="button"
      className="reach-row person-row"
      aria-label={action.label}
      disabled={action.disabled}
      onClick={action.onClick}
    >
      {lead}
      <span className="person-row__text">
        <span className="person-row__name">{name}</span>
        {sub === undefined ? null : <span className="person-row__sub">{sub}</span>}
      </span>
      {tag === undefined ? null : <span className="person-row__tag">{tag}</span>}
      {(chevron ?? tag === undefined) ? <ChevronRightIcon className="person-row__chevron" /> : null}
    </button>
  );
}
