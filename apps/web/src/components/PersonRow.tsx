import type { ComponentType, ReactNode } from 'react';
import { ChevronRightIcon, PlusIcon } from './icons';
import '../styles/person-row.css';

interface PersonRowProps {
  /** The avatar, or for an add row the icon drawn in a dashed circle. */
  lead: ReactNode;
  name: ReactNode;
  sub?: ReactNode;
  /** A short tag at the end, such as "This device". */
  tag?: string;
  /** The end chevron. Default: shown unless there is a tag. */
  chevron?: boolean;
  /** A row that adds or changes something, not a person: muted, its lead in a dashed circle. */
  add?: boolean;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}

/**
 * One person in a plain list, no card (boards Join, Members): avatar, name, a line under it, and
 * a tag or chevron. Put rows in `<ul className="person-list">`.
 */
export function PersonRow({
  lead,
  name,
  sub,
  tag,
  chevron,
  add = false,
  ...action
}: PersonRowProps) {
  return (
    <button
      type="button"
      className={add ? 'person-row person-row--add' : 'person-row'}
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

/** The lead of an add row: an icon in a dashed circle ("I'm not listed", "Add a member"). */
export function PersonAddTile({
  Icon = PlusIcon,
}: {
  Icon?: ComponentType<{ className?: string }>;
}) {
  return (
    <span className="person-row__add-tile" aria-hidden="true">
      <Icon className="person-row__add-icon" />
    </span>
  );
}
