import { nameSkeleton } from './lookalike';
import {
  CurrencyCode,
  DeviceId,
  GroupId,
  MAX_MEMBER_NAME_LENGTH,
  MAX_TITLE_LENGTH,
  MemberId,
  Sha256Hex,
  Timestamp,
  label,
  type Split,
} from '@balance/schema';
import { compareMemberIds } from '../money/allocate';
import { isCurrencyCode } from '../money/currency';
import { convertMinor } from '../fx/convert';
import { computeShares } from '../split/compute';
import type { PlanIssues } from './events';
import { issue, type BlockerCode, type ImportIssue } from './issues';
import type {
  CurrencyCheck,
  ExistingMember,
  MemberBalanceCheck,
  PlannedMember,
  SplitwiseImportOptions,
} from './plan';
import type { SplitwiseMember } from './splitwise';

/** Helpers that more than one import source uses (F13). */

/** Name key for matching: NFC, outer spaces removed, lower case. */
export function normalName(name: string): string {
  return name.normalize('NFC').trim().toLowerCase();
}

/** Cuts text to `max` code points. */
function cutText(text: string, max: number): string {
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

/** Wording of the mapping issues: Splitwise maps member columns, other sources members. */
type MemberNoun = 'column' | 'member';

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
function newMember(
  walk: MappingWalk,
  planned: SourcePart,
  name: string,
  id: string,
): PlannedMember {
  const { out } = walk;
  const clean = cleanLabel(name, MAX_MEMBER_NAME_LENGTH);
  if (clean === null) {
    out.blockers.push(
      issue(
        'MEMBER_NAME_INVALID',
        'A new member name is empty or has invalid characters',
        null,
        planned.column,
      ),
    );
    return { ...planned, action: 'create', memberId: id, name: null };
  }
  if (clean.shortened) {
    out.warnings.push(
      issue(
        'NAME_SHORTENED',
        'A member name was shortened to the length limit',
        null,
        planned.column,
      ),
    );
  }
  const key = normalName(clean.text);
  const skeleton = nameSkeleton(clean.text);
  if (walk.takenNames.has(key)) {
    out.warnings.push(
      issue('DUPLICATE_NAME', 'Two members will have the same name', null, planned.column),
    );
  } else if (walk.takenSkeletons.has(skeleton)) {
    // Another script or a digit for a letter (M4 security review, T17).
    out.warnings.push(
      issue('LOOKALIKE_NAME', 'Two members will have names that look alike', null, planned.column),
    );
  }
  walk.takenNames.add(key);
  walk.takenSkeletons.add(skeleton);
  return { ...planned, action: 'create', memberId: id, name: clean.text };
}

/** A source member mapped to a member the group has. */
function existingMember(walk: MappingWalk, planned: SourcePart, memberId: string): PlannedMember {
  const { out, noun } = walk;
  const found = walk.existingById.get(memberId);
  if (found === undefined) {
    out.blockers.push(
      issue(
        'MEMBER_UNKNOWN',
        `A ${noun} is mapped to a member the group does not have`,
        null,
        planned.column,
      ),
    );
    return { ...planned, action: 'map', memberId: null, name: null };
  }
  if (walk.usedExisting.has(found.id)) {
    out.blockers.push(
      issue(
        'MEMBER_MAPPED_TWICE',
        `Two ${noun}s are mapped to the same member`,
        null,
        planned.column,
      ),
    );
  }
  if (found.archived === true) {
    out.warnings.push(
      issue('MEMBER_ARCHIVED', `A ${noun} is mapped to an archived member`, null, planned.column),
    );
  }
  walk.usedExisting.add(found.id);
  return { ...planned, action: 'map', memberId: found.id, name: found.name };
}

/**
 * Applies the wizard mapping to the source members (04 Algorithms sections 10.9 and 11), adding
 * its issues to `out`. Takes one ID from `options.nextId` for each member mapped "new", in member
 * order. `noun` names what is mapped in the issue texts: Splitwise maps member columns.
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

/**
 * The start of every plan: takes the batch ID, then adds the blockers for an invalid context and
 * for each row the reader left out.
 */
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

/** True when a foreign amount converts to less than one base minor unit (a settlement needs 1). */
export function belowOneMinorUnit(
  amount: number,
  rate: string | undefined,
  currency: string,
  base: string,
): boolean {
  if (currency === base || rate === undefined) return false;
  try {
    return convertMinor(amount, rate, currency, base) < 1;
  } catch {
    return false;
  }
}

/** Where a row title comes from, for the warnings when it is replaced or shortened. */
interface TitleSource {
  readonly raw: string;
  /** What the file calls the field: `description` (Splitwise) or `purpose` (Settle Up). */
  readonly field: string;
  readonly fallback: string;
  readonly line: number;
  /** The column of the field; no replaced warning without one. */
  readonly column: number | null;
}

/** The title of an expense row, with a warning when the source text was replaced or shortened. */
export function rowTitle(source: TitleSource, out: PlanIssues): string {
  const { field, line, column } = source;
  const title = cleanLabel(source.raw, MAX_TITLE_LENGTH);
  if (title === null && column !== null) {
    out.warnings.push(
      issue(
        'TITLE_REPLACED',
        `A ${field} could not be used as a title and was replaced`,
        line,
        column,
      ),
    );
  } else if (title?.shortened === true) {
    out.warnings.push(
      issue('TITLE_SHORTENED', `A ${field} was shortened to the title length limit`, line, column),
    );
  }
  return title?.text ?? source.fallback;
}

/** A skipped member must have no amounts in a planned row. */
export function skippedMemberBlockers(
  members: readonly PlannedMember[],
  item: { readonly row: { readonly line: number }; readonly delta: readonly number[] } & {
    readonly expense?: { readonly paid: readonly number[]; readonly owed: readonly number[] };
  },
  out: PlanIssues,
  noun: MemberNoun = 'member',
): void {
  item.delta.forEach((d, i) => {
    const touched =
      d !== 0 || (item.expense?.paid[i] ?? 0) !== 0 || (item.expense?.owed[i] ?? 0) !== 0;
    if (touched && members[i]?.action === 'skip') {
      out.blockers.push(
        issue(
          'SKIPPED_MEMBER_HAS_AMOUNTS',
          noun === 'column'
            ? 'A skipped member column has amounts'
            : 'A skipped member has amounts',
          item.row.line,
          members[i]?.column ?? null,
        ),
      );
    }
  });
}

/** What the balance table of one currency compares. */
export interface CurrencySums {
  readonly code: string;
  readonly base: string;
  readonly rate: string | null;
  readonly rowCount: number;
  /** Balance change of each member index that the file states. */
  readonly columns: readonly bigint[] | undefined;
  /** The same, from the planned items. */
  readonly imported: readonly bigint[] | undefined;
  /** The Splitwise "Total balance" row of the currency, if any. */
  readonly total?: { readonly line: number; readonly balances: readonly number[] };
}

/**
 * The balance table of one currency: for each member, the imported balance change must equal
 * the file's sum, and that sum must equal the "Total balance" row when there is one.
 */
export function currencyCheck(
  sourceMembers: readonly SplitwiseMember[],
  members: readonly PlannedMember[],
  sums: CurrencySums,
  out: PlanIssues,
): CurrencyCheck {
  const { code, total } = sums;
  const checks = sourceMembers.map((m): MemberBalanceCheck => {
    const columnSum = Number(sums.columns?.[m.index] ?? 0n);
    const value = Number(sums.imported?.[m.index] ?? 0n);
    const totalRow = total === undefined ? null : (total.balances[m.index] as number);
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
