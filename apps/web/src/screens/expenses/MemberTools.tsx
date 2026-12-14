import { useId } from 'react';
import { t } from '../../i18n';

/** A name filter (and, for the split editor, Everyone / No one) shows above this many members. */
const MEMBER_TOOLS_FROM = 10;

/** True when a member list is long enough to need the filter. */
export function needsMemberTools(count: number): boolean {
  return count > MEMBER_TOOLS_FROM;
}

/** Members whose name contains the text, ignoring case. An empty text keeps everyone. */
export function filterMembers<T extends { name: string }>(
  members: readonly T[],
  query: string,
): T[] {
  const needle = query.trim().toLocaleLowerCase();
  if (needle === '') return [...members];
  return members.filter((m) => m.name.toLocaleLowerCase().includes(needle));
}

interface MemberToolsProps {
  query: string;
  onQuery: (query: string) => void;
  /** With both handlers the bar also offers Everyone and No one, and `selected` is counted. */
  onEveryone?: () => void;
  onNoOne?: () => void;
  selected?: number;
  total: number;
}

/**
 * Controls above a long member list: a name filter, and optionally "Everyone" and "No one".
 * The shortcuts act on the whole list, not only on the names that the filter shows.
 */
export function MemberTools(props: MemberToolsProps) {
  const s = t.expenses.split;
  const id = useId();
  const bulk = props.onEveryone !== undefined && props.onNoOne !== undefined;
  return (
    <div className="member-tools">
      <div className="member-tools__filter">
        <label className="sr-only" htmlFor={id}>
          {t.common.findAMember}
        </label>
        <input
          id={id}
          type="search"
          className="input"
          autoComplete="off"
          enterKeyHint="search"
          placeholder={t.common.findAMember}
          value={props.query}
          onChange={(e) => props.onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.preventDefault();
          }}
        />
      </div>
      {bulk ? (
        <div className="member-tools__bulk">
          <button type="button" className="button button--secondary" onClick={props.onEveryone}>
            {s.everyone}
          </button>
          <button type="button" className="button button--secondary" onClick={props.onNoOne}>
            {s.noOne}
          </button>
          {props.selected === undefined ? null : (
            <span className="member-tools__count" role="status">
              {s.selectedCount(props.selected, props.total)}
            </span>
          )}
        </div>
      ) : null}
    </div>
  );
}
