import { nameSkeleton } from './lookalike';
import {
  CurrencyCode,
  DeviceId,
  GroupId,
  MAX_MEMBER_NAME_LENGTH,
  MemberId,
  Sha256Hex,
  Timestamp,
  label,
  type Split,
} from '@balance/schema';
import { compareMemberIds } from '../money/allocate';
import { isCurrencyCode } from '../money/currency';
import { computeShares } from '../split/compute';
import { issue, type BlockerCode, type ImportIssue, type WarningCode } from './issues';
import type { ExistingMember, MemberMapping, PlannedMember, SplitwiseImportOptions } from './plan';
import type { SplitwiseMember } from './splitwise';

/**
 * Helpers that more than one import source uses (F13). The Splitwise planner keeps its own
 * copies for now; they have the same rules.
 */

/** Name key for matching: NFC, outer spaces removed, lower case. */
export function normalName(name: string): string {
  return name.normalize('NFC').trim().toLowerCase();
}

/** Cuts text to `max` code points. */
export function cutText(text: string, max: number): string {
  const points = Array.from(text);
  return points.length > max ? points.slice(0, max).join('') : text;
}

/** Display text through the schema `label` rule, shortened when too long; null when unusable. */
export function cleanLabel(raw: string, max: number): { text: string; shortened: boolean } | null {
  const trimmed = raw.trim();
  const short = cutText(trimmed, max);
  const parsed = label(max).safeParse(short);
  return parsed.success ? { text: parsed.data, shortened: short !== trimmed } : null;
}

/** True when `record` has its own property `key` (not one from the prototype). */
export function hasOwn(record: Readonly<Record<string, string>>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

/** True when the group, author, device, time, base currency, and file hash are valid. */
export function validImportContext(options: SplitwiseImportOptions): boolean {
  return (
    GroupId.safeParse(options.groupId).success &&
    MemberId.safeParse(options.authorMemberId).success &&
    DeviceId.safeParse(options.deviceId).success &&
    Timestamp.safeParse(options.clientTs).success &&
    CurrencyCode.safeParse(options.baseCurrency).success &&
    isCurrencyCode(options.baseCurrency) &&
    Sha256Hex.safeParse(options.fileSha256).success
  );
}

/** One payer or share line of a planned expense. */
export interface MemberLine {
  readonly member_id: string;
  readonly amount: number;
}

/** Equal split when its shares equal the owed lines exactly, else an exact split. */
export function chooseSplit(
  amount: number,
  owed: readonly MemberLine[],
): { split: Split; shares: MemberLine[] } {
  const ids = owed.map((l) => l.member_id).sort(compareMemberIds);
  const byId = new Map(owed.map((l) => [l.member_id, l.amount]));
  const equal = {
    method: 'equal',
    inputs: { participants: ids.map((member_id) => ({ member_id })) },
  } as Split;
  const shares = computeShares(amount, equal, { memberIds: ids });
  if (shares.every((s) => s.amount === byId.get(s.member_id))) {
    return {
      split: equal,
      shares: shares.map((s) => ({ member_id: s.member_id, amount: s.amount })),
    };
  }
  const sorted = ids.map((id) => ({ member_id: id, amount: byId.get(id) as number }));
  return {
    split: { method: 'exact', inputs: { participants: sorted } } as Split,
    shares: sorted,
  };
}

/** Result of `planMembers`. */
export interface PlannedMembers {
  readonly members: PlannedMember[];
  readonly blockers: ImportIssue<BlockerCode>[];
  readonly warnings: ImportIssue<WarningCode>[];
}

/**
 * Applies the wizard mapping to the source members (04 Algorithms sections 10.9 and 11). Takes
 * one ID from `nextId` for each member mapped "new", in member order. Same rules and messages
 * as the Splitwise planner.
 */
export function planMembers(
  sourceMembers: readonly SplitwiseMember[],
  mapping: readonly MemberMapping[],
  existing: readonly ExistingMember[],
  nextId: () => string,
): PlannedMembers {
  const blockers: ImportIssue<BlockerCode>[] = [];
  const warnings: ImportIssue<WarningCode>[] = [];
  const existingById = new Map(existing.map((m) => [m.id, m]));
  const usedExisting = new Set<string>();
  const members: PlannedMember[] = [];
  const mappingOk = mapping.length === sourceMembers.length;
  if (!mappingOk) {
    blockers.push(
      issue('MAPPING_INVALID', 'The member mapping does not have one entry for each member'),
    );
  }
  const takenNames = new Set(existing.map((m) => normalName(m.name)));
  const takenSkeletons = new Set(existing.map((m) => nameSkeleton(m.name)));
  for (const m of sourceMembers) {
    const map = mappingOk ? mapping[m.index] : undefined;
    const planned = { index: m.index, column: m.column, sourceName: m.name };
    if (map === undefined) {
      members.push({ ...planned, action: 'skip', memberId: null, name: null });
      continue;
    }
    if (map.kind === 'skip') {
      members.push({ ...planned, action: 'skip', memberId: null, name: null });
      continue;
    }
    if (map.kind === 'new') {
      const clean = cleanLabel(map.name, MAX_MEMBER_NAME_LENGTH);
      const id = nextId();
      if (clean === null) {
        blockers.push(
          issue(
            'MEMBER_NAME_INVALID',
            'A new member name is empty or has invalid characters',
            null,
            m.column,
          ),
        );
        members.push({ ...planned, action: 'create', memberId: id, name: null });
        continue;
      }
      if (clean.shortened) {
        warnings.push(
          issue(
            'NAME_SHORTENED',
            'A member name was shortened to the length limit',
            null,
            m.column,
          ),
        );
      }
      const key = normalName(clean.text);
      const skeleton = nameSkeleton(clean.text);
      if (takenNames.has(key)) {
        warnings.push(
          issue('DUPLICATE_NAME', 'Two members will have the same name', null, m.column),
        );
      } else if (takenSkeletons.has(skeleton)) {
        // Another script or a digit for a letter (security review M4-13, T17).
        warnings.push(
          issue('LOOKALIKE_NAME', 'Two members will have names that look alike', null, m.column),
        );
      }
      takenNames.add(key);
      takenSkeletons.add(skeleton);
      members.push({ ...planned, action: 'create', memberId: id, name: clean.text });
      continue;
    }
    const found = existingById.get(map.memberId);
    if (found === undefined) {
      blockers.push(
        issue(
          'MEMBER_UNKNOWN',
          'A member is mapped to a member the group does not have',
          null,
          m.column,
        ),
      );
      members.push({ ...planned, action: 'map', memberId: null, name: null });
      continue;
    }
    if (usedExisting.has(found.id)) {
      blockers.push(
        issue('MEMBER_MAPPED_TWICE', 'Two members are mapped to the same member', null, m.column),
      );
    }
    if (found.archived === true) {
      warnings.push(
        issue('MEMBER_ARCHIVED', 'A member is mapped to an archived member', null, m.column),
      );
    }
    usedExisting.add(found.id);
    members.push({ ...planned, action: 'map', memberId: found.id, name: found.name });
  }
  return { members, blockers, warnings };
}
