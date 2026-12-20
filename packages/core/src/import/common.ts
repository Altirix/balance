import { at } from '../lookup';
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
} from '@balance/schema';
import { isCurrencyCode } from '../money/currency';
import type { PlanIssues } from './events';
import { issue, type BlockerCode, type ImportIssue, type WarningCode } from './issues';
import type { CurrencyCheck, ExistingMember, PlannedMember, SplitwiseImportOptions } from './plan';
import type { SplitwiseMember } from './splitwise';

/** Name key for matching: NFC, outer spaces removed, lower case. */
export function normalName(name: string): string {
  return name.normalize('NFC').trim().toLowerCase();
}

/** Display text through the schema `label` rule, cut to `max` code points; null when unusable. */
export function cleanLabel(raw: string, max: number): { text: string; shortened: boolean } | null {
  const trimmed = raw.trim();
  const short = Array.from(trimmed).slice(0, max).join('');
  const parsed = label(max).safeParse(short);
  return parsed.success ? { text: parsed.data, shortened: short !== trimmed } : null;
}

/** True when the group, author, device, time, base currency, and file hash are valid. */
function validImportContext(options: SplitwiseImportOptions): boolean {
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

/** Wording of the mapping issues: Splitwise maps member columns, other sources members. */
export type MemberNoun = 'column' | 'member';

/** The state of a mapping walk: issues so far, and the names and members already taken. */
interface MappingWalk {
  readonly out: PlanIssues;
  readonly noun: MemberNoun;
  readonly existingById: ReadonlyMap<string, ExistingMember>;
  readonly usedExisting: Set<string>;
  readonly takenNames: Set<string>;
  readonly takenSkeletons: Set<string>;
}

type SourcePart = Pick<PlannedMember, 'index' | 'column' | 'sourceName'>;

/** A source member mapped "new": takes its ID, cleans the name, and warns about lookalikes. */
function newMember(walk: MappingWalk, planned: SourcePart, name: string, id: string) {
  const { out } = walk;
  const warn = (code: WarningCode, text: string) =>
    out.warnings.push(issue(code, text, null, planned.column));
  const clean = cleanLabel(name, MAX_MEMBER_NAME_LENGTH);
  if (clean === null) {
    const text = 'A new member name is empty or has invalid characters';
    out.blockers.push(issue('MEMBER_NAME_INVALID', text, null, planned.column));
    return { ...planned, action: 'create' as const, memberId: id, name: null };
  }
  if (clean.shortened) warn('NAME_SHORTENED', 'A member name was shortened to the length limit');
  const key = normalName(clean.text);
  const skeleton = nameSkeleton(clean.text);
  if (walk.takenNames.has(key)) {
    warn('DUPLICATE_NAME', 'Two members will have the same name');
  } else if (walk.takenSkeletons.has(skeleton)) {
    // Another script or a digit for a letter (M4 security review, T17).
    warn('LOOKALIKE_NAME', 'Two members will have names that look alike');
  }
  walk.takenNames.add(key);
  walk.takenSkeletons.add(skeleton);
  return { ...planned, action: 'create' as const, memberId: id, name: clean.text };
}

/** A source member mapped to a member the group has. */
function existingMember(walk: MappingWalk, planned: SourcePart, memberId: string): PlannedMember {
  const { out, noun } = walk;
  const block = (code: BlockerCode, text: string) =>
    out.blockers.push(issue(code, text, null, planned.column));
  const found = walk.existingById.get(memberId);
  if (found === undefined) {
    block('MEMBER_UNKNOWN', `A ${noun} is mapped to a member the group does not have`);
    return { ...planned, action: 'map', memberId: null, name: null };
  }
  if (walk.usedExisting.has(found.id)) {
    block('MEMBER_MAPPED_TWICE', `Two ${noun}s are mapped to the same member`);
  }
  if (found.archived === true) {
    const text = `A ${noun} is mapped to an archived member`;
    out.warnings.push(issue('MEMBER_ARCHIVED', text, null, planned.column));
  }
  walk.usedExisting.add(found.id);
  return { ...planned, action: 'map', memberId: found.id, name: found.name };
}

/**
 * Applies the wizard mapping to the source members (04 Algorithms sections 10.9 and 11), taking
 * one ID from `options.nextId` for each member mapped "new", in member order.
 */
export function planMembers(
  sourceMembers: readonly SplitwiseMember[],
  options: SplitwiseImportOptions,
  out: PlanIssues,
  noun: MemberNoun = 'member',
): PlannedMember[] {
  const { mapping, existingMembers: existing } = options;
  const mappingOk = mapping.length === sourceMembers.length;
  if (!mappingOk) {
    out.blockers.push(
      issue('MAPPING_INVALID', `The member mapping does not have one entry for each ${noun}`),
    );
  }
  const walk: MappingWalk = {
    out,
    noun,
    existingById: new Map(existing.map((m) => [m.id, m])),
    usedExisting: new Set(),
    takenNames: new Set(existing.map((m) => normalName(m.name))),
    takenSkeletons: new Set(existing.map((m) => nameSkeleton(m.name))),
  };
  return sourceMembers.map((m): PlannedMember => {
    const map = mappingOk ? mapping[m.index] : undefined;
    const planned = { index: m.index, column: m.column, sourceName: m.name };
    if (map === undefined || map.kind === 'skip') {
      return { ...planned, action: 'skip', memberId: null, name: null };
    }
    if (map.kind === 'new') return newMember(walk, planned, map.name, options.nextId());
    return existingMember(walk, planned, map.memberId);
  });
}

/** The start of every plan: the batch ID, and blockers for a bad context and each row error. */
export function startPlan(
  file: { readonly rowErrors: readonly ImportIssue[] },
  options: SplitwiseImportOptions,
): { out: PlanIssues; batchId: string } {
  const out: PlanIssues = { blockers: [], warnings: [] };
  const batchId = options.nextId();
  if (!validImportContext(options)) {
    out.blockers.push(
      issue('OPTIONS_INVALID', 'The group, author, device, time, or file hash is not valid'),
    );
  }
  for (const e of file.rowErrors) {
    out.blockers.push(
      issue('ROW_ERROR', `A row could not be read: ${e.message}`, e.line, e.column),
    );
  }
  return { out, batchId };
}

/** What the balance table of one currency compares, by member index. */
interface CurrencySums {
  readonly code: string;
  readonly base: string;
  readonly rate: string | null;
  readonly rowCount: number;
  /** The balance change the file states, and the one of the planned items. */
  readonly columns: readonly bigint[] | undefined;
  readonly imported: readonly bigint[] | undefined;
  /** The Splitwise "Total balance" row of the currency, if any. */
  readonly total?: { readonly line: number; readonly balances: readonly number[] };
}

/**
 * The balance table of one currency: each member's imported balance change must equal the file's
 * sum, and that sum the "Total balance" row when there is one.
 */
export function currencyCheck(
  sourceMembers: readonly SplitwiseMember[],
  members: readonly PlannedMember[],
  sums: CurrencySums,
  out: PlanIssues,
): CurrencyCheck {
  const { code, total } = sums;
  const checks = sourceMembers.map((m): CurrencyCheck['members'][number] => {
    const columnSum = Number(sums.columns?.[m.index] ?? 0n);
    const value = Number(sums.imported?.[m.index] ?? 0n);
    const totalRow = total === undefined ? null : at(total.balances, m.index);
    if (total !== undefined && totalRow !== columnSum) {
      out.blockers.push(
        issue(
          'TOTAL_MISMATCH',
          `The ${code} rows of a member do not add up to the total balance row`,
          total.line,
          m.column,
        ),
      );
    }
    if (value !== columnSum) out.blockers.push(balanceMismatch(code, m.column));
    return {
      index: m.index,
      name: m.name,
      memberId: members[m.index]?.memberId ?? null,
      totalRow,
      columnSum,
      imported: value,
      matches: value === columnSum && (totalRow === null || totalRow === columnSum),
    };
  });
  return {
    currency: code,
    isBase: code === sums.base,
    rate: sums.rate,
    rowCount: sums.rowCount,
    totalRowPresent: total !== undefined,
    members: checks,
    matches: checks.every((c) => c.matches),
  };
}

export function balanceMismatch(code: string, column: number | null): ImportIssue<BlockerCode> {
  return issue(
    'BALANCE_MISMATCH',
    `The imported ${code} balance of a member differs from the file`,
    null,
    column,
  );
}
