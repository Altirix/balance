import type { MemberRecord, ProjectionState } from '@balance/core';
import { compareMemberIds } from '@balance/core';

/** A member with the unique text used as a column header. */
export interface ColumnMember {
  readonly id: string;
  readonly name: string;
  /** Header text. A repeated name gets a number so two columns never share a header. */
  readonly header: string;
}

function firstJoin(member: MemberRecord): string {
  return member.data.periods[0]?.join_date ?? '';
}

/** Members in join order, then ID order. */
export function membersByJoin(state: ProjectionState): MemberRecord[] {
  return Object.values(state.members).sort(
    (a, b) => firstJoin(a).localeCompare(firstJoin(b)) || compareMemberIds(a.id, b.id),
  );
}

/**
 * The members that get a column: everyone who has not been archived, and an archived member who
 * still takes part in a row or has a balance. Headers are made unique.
 */
export function columnMembers(
  state: ProjectionState,
  involved: ReadonlySet<string>,
): ColumnMember[] {
  const seen = new Map<string, number>();
  const result: ColumnMember[] = [];
  for (const member of membersByJoin(state)) {
    if (member.archived && !involved.has(member.id)) continue;
    const name = member.data.name;
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    result.push({ id: member.id, name, header: count === 1 ? name : `${name} (${count})` });
  }
  return result;
}
