import type { ProjectionState } from '@balance/core';
import { memberTones } from '../../group/local';
import { selectableMembers, type MemberOption } from '../expenses/members';

/** The members a charge of the scanned receipt can go to, and the avatar tone of each. */
export interface ScanPeople {
  members: MemberOption[];
  tones: ReadonlyMap<string, number>;
}

export function scanPeople(state: ProjectionState): ScanPeople {
  return { members: selectableMembers(state), tones: memberTones(state) };
}
