import type { ExistingMember, MemberMapping, ProjectionState } from '@balance/core';
import type { PlanInput } from './compute';
import type { SourceId } from './source';

/** Members of the group for the mapping step, in the order the roster shows them. */
export function existingMembersOf(state: ProjectionState): ExistingMember[] {
  return Object.values(state.members)
    .map((record) => ({
      id: record.id,
      name: record.data.name,
      archived: record.archived,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Inputs of `planSplitwiseImport` from the group, the device, and the choices of the wizard. */
export function planInputFor(args: {
  readonly groupId: string;
  readonly baseCurrency: string;
  readonly authorMemberId: string;
  readonly deviceId: string;
  readonly state: ProjectionState;
  readonly mapping: readonly MemberMapping[];
  readonly rates: Readonly<Record<string, string>>;
  readonly fileSha256: string;
  readonly source?: SourceId;
  readonly useFileRates?: boolean;
  readonly now?: Date;
}): PlanInput {
  return {
    groupId: args.groupId,
    baseCurrency: args.baseCurrency,
    authorMemberId: args.authorMemberId,
    deviceId: args.deviceId,
    clientTs: (args.now ?? new Date()).toISOString(),
    existingMembers: existingMembersOf(args.state),
    mapping: args.mapping,
    rates: args.rates,
    fileSha256: args.fileSha256,
    ...(args.source === undefined ? {} : { source: args.source }),
    ...(args.useFileRates === undefined ? {} : { useFileRates: args.useFileRates }),
  };
}
