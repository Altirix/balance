import { nameSkeleton } from './lookalike';
import {
  ClientEvent,
  CurrencyCode,
  DeviceId,
  GroupId,
  MAX_MEMBER_NAME_LENGTH,
  MAX_TITLE_LENGTH,
  MemberId,
  Sha256Hex,
  Timestamp,
  label,
  type ExpenseCreatedPayload,
  type Split,
} from '@balance/schema';
import { convertMinor } from '../fx/convert';
import { convertExpenseLines } from '../fx/lines';
import { SAME_CURRENCY_RATE } from '../fx/limits';
import { normalizeRate } from '../fx/rate';
import { compareMemberIds } from '../money/allocate';
import { isCurrencyCode } from '../money/currency';
import { validateExpenseInvariants, validateSettlementRate } from '../projection/invariants';
import { computeShares } from '../split/compute';
import { splitwiseCategoryEntityId } from './categories';
import {
  issue,
  type BlockerCode,
  type ImportIssue,
  type SkipReason,
  type WarningCode,
} from './issues';
import { rebuildExpense, rebuildTransfer } from './rebuild';
import type { SplitwiseFile, SplitwiseRow } from './splitwise';

/** Event schema version that the importer writes (same as the web client). */
export const IMPORT_EVENT_SCHEMA_VERSION = 1;

/** Title of an imported expense whose description cannot be used as a title. */
export const IMPORT_FALLBACK_TITLE = 'Splitwise expense';

/** What to do with one Splitwise member column. */
export type MemberMapping =
  /** Add a new member with this name. */
  | { readonly kind: 'new'; readonly name: string }
  /** Use a member that the group already has. */
  | { readonly kind: 'existing'; readonly memberId: string }
  /** Leave the column out. Allowed only when every amount in it is 0. */
  | { readonly kind: 'skip' };

/** A member of the target group, for the mapping step. */
export interface ExistingMember {
  readonly id: string;
  readonly name: string;
  readonly archived?: boolean;
}

/** Who writes the import events, where, and when. */
export interface ImportContext {
  readonly groupId: string;
  /** Base currency of the group. */
  readonly baseCurrency: string;
  /** The member who imports. Every event is written as this member (D29). */
  readonly authorMemberId: string;
  readonly deviceId: string;
  /** `client_ts` of every event: an ISO UTC timestamp. */
  readonly clientTs: string;
}

/** Inputs of `planSplitwiseImport`. */
export interface SplitwiseImportOptions extends ImportContext {
  readonly existingMembers: readonly ExistingMember[];
  /** One entry for each member column of the file, in order. `suggestMemberMapping` gives a start. */
  readonly mapping: readonly MemberMapping[];
  /**
   * Manual rate for each currency of the file other than the base currency: base units for 1
   * unit, as a plain decimal string (04 Algorithms section 10.5). Keys are currency codes.
   */
  readonly rates: Readonly<Record<string, string>>;
  /** Lower-case hex SHA-256 of the file bytes, for `import.committed`. */
  readonly fileSha256: string;
  /**
   * Source of new UUIDv7 IDs. The plan takes IDs in a fixed order (batch, new members, rows,
   * events), so the same file, options, and ID sequence give the same plan.
   */
  readonly nextId: () => string;
}

/** One member column and what the import does with it. */
export interface PlannedMember {
  readonly index: number;
  readonly column: number;
  readonly sourceName: string;
  readonly action: 'create' | 'map' | 'skip';
  /** New or existing member ID; null when skipped or when the mapping is invalid. */
  readonly memberId: string | null;
  /** Name of the new member, or of the existing one. */
  readonly name: string | null;
}

/** One row that becomes an event. */
export interface PlannedRow {
  readonly line: number;
  readonly kind: 'expense' | 'settlement';
  readonly entityId: string;
  readonly date: string;
  readonly currency: string;
  /** Expense amount or settlement amount, in minor units of `currency`. */
  readonly amount: number;
  /** Split method of an expense (equal when the owed amounts are an equal split). */
  readonly split: 'equal' | 'exact' | null;
}

/** One row that creates no event, and why. */
export interface SkippedRow {
  readonly line: number;
  readonly reason: SkipReason;
}

/** Balance check of one member column in one currency, in minor units of that currency. */
export interface MemberBalanceCheck {
  readonly index: number;
  readonly name: string;
  readonly memberId: string | null;
  /** Value of the "Total balance" row; null when the file has no total row for the currency. */
  readonly totalRow: number | null;
  /** Sum of the column over the rows that were read. */
  readonly columnSum: number;
  /** Balance change that the planned events give the member. */
  readonly imported: number;
  readonly matches: boolean;
}

/** Balance table of one currency. */
export interface CurrencyCheck {
  readonly currency: string;
  readonly isBase: boolean;
  /** Rate used for base amounts: "1" for the base currency, the manual rate, or null if missing. */
  readonly rate: string | null;
  readonly rowCount: number;
  readonly totalRowPresent: boolean;
  readonly members: readonly MemberBalanceCheck[];
  readonly matches: boolean;
}

/** Balance change of one member in the base currency. */
export interface BaseBalance {
  readonly memberId: string;
  readonly amount: number;
}

/** Counts for the preview. */
export interface ImportCounts {
  readonly rows: number;
  readonly expenses: number;
  readonly settlements: number;
  readonly skipped: number;
  readonly rowErrors: number;
  readonly membersCreated: number;
  readonly membersMapped: number;
  readonly membersSkipped: number;
  /** Events in `events`, `import.committed` included; 0 when the plan is not ready. */
  readonly events: number;
}

/** Everything the import wizard previews, and the events it pushes on Confirm. */
export interface ImportPlan {
  /** True when there is no blocker. Only then `events` holds the batch. */
  readonly ready: boolean;
  readonly batchId: string;
  readonly blockers: readonly ImportIssue<BlockerCode>[];
  readonly warnings: readonly ImportIssue<WarningCode>[];
  readonly members: readonly PlannedMember[];
  readonly rows: readonly PlannedRow[];
  readonly skipped: readonly SkippedRow[];
  /** One table for each currency of the file, in code order. */
  readonly currencies: readonly CurrencyCheck[];
  /** Base currency balance change of each member; null when a rate is missing. */
  readonly baseBalances: readonly BaseBalance[] | null;
  readonly counts: ImportCounts;
  /** Earliest and latest row date; null when the file has no rows. */
  readonly dateRange: { readonly from: string; readonly to: string } | null;
  /**
   * The import batch: `member.added`, then `expense.created` and `settlement.created` in file
   * order, all with `batch_id`, then `import.committed`. Every event passed `ClientEvent` and the
   * core invariants. Empty when the plan is not ready.
   */
  readonly events: readonly ClientEvent[];
}

function normalName(name: string): string {
  return name.normalize('NFC').trim().toLowerCase();
}

/**
 * First mapping for the wizard: a column whose name equals the name of exactly one active
 * existing member (case and spaces ignored), and is unique among the columns, maps to it; any
 * other column becomes a new member with the Splitwise name.
 */
export function suggestMemberMapping(
  file: Pick<SplitwiseFile, 'members'>,
  existing: readonly ExistingMember[],
): MemberMapping[] {
  const columnCount = new Map<string, number>();
  for (const m of file.members) {
    const key = normalName(m.name);
    columnCount.set(key, (columnCount.get(key) ?? 0) + 1);
  }
  const byName = new Map<string, ExistingMember[]>();
  for (const e of existing) {
    if (e.archived === true) continue;
    const key = normalName(e.name);
    byName.set(key, [...(byName.get(key) ?? []), e]);
  }
  return file.members.map((m): MemberMapping => {
    const key = normalName(m.name);
    const matches = byName.get(key);
    if (columnCount.get(key) === 1 && matches?.length === 1 && matches[0] !== undefined) {
      return { kind: 'existing', memberId: matches[0].id };
    }
    return { kind: 'new', name: m.name };
  });
}

/** Currencies of the file rows other than the base currency, in code order: each needs a rate. */
export function requiredRates(file: Pick<SplitwiseFile, 'rows'>, baseCurrency: string): string[] {
  const codes = new Set<string>();
  for (const r of file.rows) codes.add(r.currency);
  codes.delete(baseCurrency);
  return [...codes].sort();
}

/** Cuts text to `max` code points. */
function cut(text: string, max: number): string {
  const points = Array.from(text);
  return points.length > max ? points.slice(0, max).join('') : text;
}

/** Display text through the schema `label` rule, shortened when too long; null when unusable. */
function cleanLabel(raw: string, max: number): { text: string; shortened: boolean } | null {
  const trimmed = raw.trim();
  const short = cut(trimmed, max);
  const parsed = label(max).safeParse(short);
  return parsed.success ? { text: parsed.data, shortened: short !== trimmed } : null;
}

function hasOwn(record: Readonly<Record<string, string>>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

interface Built {
  readonly row: SplitwiseRow;
  readonly entityId: string;
  /** Balance change of each column, in row currency. */
  readonly delta: readonly number[];
  readonly expense?: {
    amount: number;
    paid: readonly number[];
    owed: readonly number[];
    title: string;
  };
  readonly transfer?: { from: number; to: number; amount: number };
}

function addTo(map: Map<string, bigint[]>, currency: string, values: readonly number[]): void {
  let sums = map.get(currency);
  if (sums === undefined) {
    sums = values.map(() => 0n);
    map.set(currency, sums);
  }
  values.forEach((v, i) => {
    sums[i] = (sums[i] as bigint) + BigInt(v);
  });
}

interface Lines {
  readonly member_id: string;
  readonly amount: number;
}

/** Equal split when its shares equal the owed lines exactly, else an exact split. */
function chooseSplit(amount: number, owed: readonly Lines[]): { split: Split; shares: Lines[] } {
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

function validContext(options: SplitwiseImportOptions): boolean {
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

/**
 * Builds the import plan of a parsed Splitwise file (F13, M4-08, 04 Algorithms section 10).
 *
 * - Members: each column is created, mapped to an existing member, or skipped (`mapping`).
 * - Rows: an expense row becomes `expense.created` with payers and shares rebuilt from the nets
 *   (`rebuildExpense`); a clean payment row becomes `settlement.created` (`rebuildTransfer`);
 *   a row that changes no balance is skipped with a reason.
 * - Currencies: rows keep their currency. A row in the base currency has rate 1. A row in another
 *   currency uses the manual rate the user gives for that currency (`rates`), with
 *   `rate_source: manual` and base amounts from the core conversion (section 4.3).
 * - Balance check: for each currency and column, the imported balance change must equal the
 *   column sum, and the column sum must equal the "Total balance" row. Any difference is a
 *   blocker.
 * - Events are built like a device builds them, checked with `ClientEvent` and the core
 *   invariants, and carry the batch ID. The last event is `import.committed`.
 * Any blocker (row errors in the file, an invalid mapping, a missing rate, a mismatch, an invalid
 * event) makes `ready` false and `events` empty; the rest of the plan is still filled for the
 * preview. Pure and deterministic for a given `nextId` sequence. Never throws on bad input.
 */
export function planSplitwiseImport(
  file: SplitwiseFile,
  options: SplitwiseImportOptions,
): ImportPlan {
  const blockers: ImportIssue<BlockerCode>[] = [];
  const warnings: ImportIssue<WarningCode>[] = [];
  const base = options.baseCurrency;
  const batchId = options.nextId();

  if (!validContext(options)) {
    blockers.push(
      issue('OPTIONS_INVALID', 'The group, author, device, time, or file hash is not valid'),
    );
  }

  for (const e of file.rowErrors) {
    blockers.push(issue('ROW_ERROR', `A row could not be read: ${e.message}`, e.line, e.column));
  }

  // Members.
  const existingById = new Map(options.existingMembers.map((m) => [m.id, m]));
  const usedExisting = new Set<string>();
  const members: PlannedMember[] = [];
  const mappingOk = options.mapping.length === file.members.length;
  if (!mappingOk) {
    blockers.push(
      issue('MAPPING_INVALID', 'The member mapping does not have one entry for each column'),
    );
  }
  const takenNames = new Set(options.existingMembers.map((m) => normalName(m.name)));
  const takenSkeletons = new Set(options.existingMembers.map((m) => nameSkeleton(m.name)));
  for (const m of file.members) {
    const map = mappingOk ? options.mapping[m.index] : undefined;
    const planned = { index: m.index, column: m.column, sourceName: m.name };
    if (map === undefined) {
      members.push({ ...planned, action: 'skip', memberId: null, name: null });
      continue;
    }
    switch (map.kind) {
      case 'new': {
        const clean = cleanLabel(map.name, MAX_MEMBER_NAME_LENGTH);
        const id = options.nextId();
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
          break;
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
        break;
      }
      case 'existing': {
        const found = existingById.get(map.memberId);
        if (found === undefined) {
          blockers.push(
            issue(
              'MEMBER_UNKNOWN',
              'A column is mapped to a member the group does not have',
              null,
              m.column,
            ),
          );
          members.push({ ...planned, action: 'map', memberId: null, name: null });
          break;
        }
        if (usedExisting.has(found.id)) {
          blockers.push(
            issue(
              'MEMBER_MAPPED_TWICE',
              'Two columns are mapped to the same member',
              null,
              m.column,
            ),
          );
        }
        if (found.archived === true) {
          warnings.push(
            issue('MEMBER_ARCHIVED', 'A column is mapped to an archived member', null, m.column),
          );
        }
        usedExisting.add(found.id);
        members.push({ ...planned, action: 'map', memberId: found.id, name: found.name });
        break;
      }
      case 'skip':
        members.push({ ...planned, action: 'skip', memberId: null, name: null });
        break;
    }
  }

  // Rates.
  const rates = new Map<string, string>([[base, SAME_CURRENCY_RATE]]);
  for (const code of requiredRates(file, base)) {
    if (!hasOwn(options.rates, code)) {
      blockers.push(issue('RATE_MISSING', `Rows in ${code} need a rate to the group currency`));
      continue;
    }
    try {
      rates.set(code, normalizeRate(options.rates[code] as string));
    } catch {
      blockers.push(issue('RATE_INVALID', `The rate for ${code} is not a usable decimal rate`));
    }
  }

  /** A settlement needs a base amount of 1 or more; a tiny foreign payment would have 0. */
  const worthLessThanOneUnit = (amount: number, currency: string): boolean => {
    const rate = rates.get(currency);
    if (currency === base || rate === undefined) return false;
    try {
      return convertMinor(amount, rate, currency, base) < 1;
    } catch {
      return false;
    }
  };

  // Rows.
  const built: Built[] = [];
  const skipped: SkippedRow[] = [];
  const columnSums = new Map<string, bigint[]>();
  const imported = new Map<string, bigint[]>();
  const rowCounts = new Map<string, number>();
  const width = file.members.length;
  for (const row of file.rows) {
    addTo(columnSums, row.currency, row.nets);
    rowCounts.set(row.currency, (rowCounts.get(row.currency) ?? 0) + 1);
    let item: Built | null = null;
    if (row.kind === 'payment') {
      const t = rebuildTransfer(row.nets);
      if (t !== null && worthLessThanOneUnit(t.amount, row.currency)) {
        warnings.push(
          issue(
            'PAYMENT_TOO_SMALL',
            'A payment is worth less than one minor unit at the given rate; it is imported as an expense',
            row.line,
          ),
        );
      } else if (t !== null) {
        if (Math.abs(row.cost) !== t.amount) {
          warnings.push(
            issue(
              'PAYMENT_AMOUNT_DIFFERS',
              'A payment cost differs from its member amounts; the member amounts are used',
              row.line,
            ),
          );
        }
        const delta = new Array<number>(width).fill(0);
        delta[t.from] = t.amount;
        delta[t.to] = -t.amount;
        item = { row, entityId: options.nextId(), delta, transfer: t };
      } else {
        warnings.push(
          issue(
            'PAYMENT_AS_EXPENSE',
            'A payment row is not between two members; it is imported as an expense',
            row.line,
          ),
        );
      }
    }
    if (item === null) {
      const r = rebuildExpense(row.cost, row.nets);
      if (r.kind === 'none') {
        skipped.push({ line: row.line, reason: r.reason });
        continue;
      }
      if (r.adjusted) {
        warnings.push(
          issue(
            'AMOUNT_ADJUSTED',
            'A row cost is smaller than its member amounts; the expense amount was raised to match them',
            row.line,
          ),
        );
      }
      const title = cleanLabel(row.description, MAX_TITLE_LENGTH);
      if (title === null) {
        warnings.push(
          issue(
            'TITLE_REPLACED',
            'A description could not be used as a title and was replaced',
            row.line,
            2,
          ),
        );
      } else if (title.shortened) {
        warnings.push(
          issue(
            'TITLE_SHORTENED',
            'A description was shortened to the title length limit',
            row.line,
            2,
          ),
        );
      }
      const delta = r.paid.map((p, i) => p - (r.owed[i] as number));
      item = {
        row,
        entityId: options.nextId(),
        delta,
        expense: {
          amount: r.amount,
          paid: r.paid,
          owed: r.owed,
          title: title?.text ?? IMPORT_FALLBACK_TITLE,
        },
      };
    }
    for (let i = 0; i < width; i++) {
      const touched =
        item.delta[i] !== 0 ||
        (item.expense?.paid[i] ?? 0) !== 0 ||
        (item.expense?.owed[i] ?? 0) !== 0;
      if (touched) {
        if (members[i]?.action === 'skip') {
          blockers.push(
            issue(
              'SKIPPED_MEMBER_HAS_AMOUNTS',
              'A skipped member column has amounts',
              row.line,
              members[i]?.column ?? null,
            ),
          );
        }
      }
    }
    addTo(imported, row.currency, item.delta);
    built.push(item);
  }

  // Balance tables.
  const totals = new Map(file.totals.map((t) => [t.currency, t]));
  const codes = [...new Set([...rowCounts.keys(), ...totals.keys()])].sort();
  const currencies: CurrencyCheck[] = codes.map((code) => {
    const total = totals.get(code);
    if (total === undefined) {
      warnings.push(issue('TOTAL_MISSING', `The file has no total balance row for ${code}`));
    }
    const sums = columnSums.get(code);
    const got = imported.get(code);
    const checks = file.members.map((m): MemberBalanceCheck => {
      const columnSum = Number(sums?.[m.index] ?? 0n);
      const value = Number(got?.[m.index] ?? 0n);
      const totalRow = total === undefined ? null : (total.balances[m.index] as number);
      const matches = value === columnSum && (totalRow === null || totalRow === columnSum);
      if (totalRow !== null && totalRow !== columnSum) {
        blockers.push(
          issue(
            'TOTAL_MISMATCH',
            `The ${code} rows of a member do not add up to the total balance row`,
            total?.line ?? null,
            m.column,
          ),
        );
      }
      if (value !== columnSum) {
        blockers.push(
          issue(
            'BALANCE_MISMATCH',
            `The imported ${code} balance of a member differs from the file`,
            null,
            m.column,
          ),
        );
      }
      return {
        index: m.index,
        name: m.name,
        memberId: members[m.index]?.memberId ?? null,
        totalRow,
        columnSum,
        imported: value,
        matches,
      };
    });
    return {
      currency: code,
      isBase: code === base,
      rate: rates.get(code) ?? null,
      rowCount: rowCounts.get(code) ?? 0,
      totalRowPresent: total !== undefined,
      members: checks,
      matches: checks.every((c) => c.matches),
    };
  });

  if (built.length === 0 && !members.some((m) => m.action === 'create')) {
    blockers.push(issue('NOTHING_TO_IMPORT', 'The file has no rows or members to import'));
  }

  const dates = file.rows.map((r) => r.date).sort();
  const dateRange =
    dates.length === 0 ? null : { from: dates[0] as string, to: dates[dates.length - 1] as string };

  const rows: PlannedRow[] = built.map((b) => ({
    line: b.row.line,
    kind: b.transfer !== undefined ? 'settlement' : 'expense',
    entityId: b.entityId,
    date: b.row.date,
    currency: b.row.currency,
    amount: b.transfer?.amount ?? b.expense?.amount ?? 0,
    split: null,
  }));

  const counts = (events: number): ImportCounts => ({
    rows: file.rows.length,
    expenses: built.filter((b) => b.expense !== undefined).length,
    settlements: built.filter((b) => b.transfer !== undefined).length,
    skipped: skipped.length,
    rowErrors: file.rowErrors.length,
    membersCreated: members.filter((m) => m.action === 'create').length,
    membersMapped: members.filter((m) => m.action === 'map').length,
    membersSkipped: members.filter((m) => m.action === 'skip').length,
    events,
  });

  const notReady = (): ImportPlan => ({
    ready: false,
    batchId,
    blockers,
    warnings,
    members,
    rows,
    skipped,
    currencies,
    baseBalances: null,
    counts: counts(0),
    dateRange,
    events: [],
  });

  if (blockers.length > 0) return notReady();

  // Events.
  const joinDate = dateRange?.from ?? options.clientTs.slice(0, 10);
  const memberIdOf = (index: number): string => members[index]?.memberId as string;
  const events: ClientEvent[] = [];
  const baseTotals = new Map<string, bigint>();
  const addBase = (id: string, v: number): void => {
    baseTotals.set(id, (baseTotals.get(id) ?? 0n) + BigInt(v));
  };
  const push = (entityId: string, body: object, line: number | null): boolean => {
    const parsed = ClientEvent.safeParse({
      id: options.nextId(),
      group_id: options.groupId,
      entity_id: entityId,
      base_version: 0,
      author_kind: 'member',
      author_member_id: options.authorMemberId,
      device_id: options.deviceId,
      batch_id: batchId,
      client_ts: options.clientTs,
      schema_version: IMPORT_EVENT_SCHEMA_VERSION,
      ...body,
    });
    if (!parsed.success) {
      blockers.push(
        issue('EVENT_INVALID', 'An event for the import did not pass the event schema', line),
      );
      return false;
    }
    events.push(parsed.data);
    return true;
  };

  for (const m of members) {
    if (m.action !== 'create' || m.memberId === null || m.name === null) continue;
    push(
      m.memberId,
      {
        type: 'member.added',
        entity_type: 'member',
        payload: {
          name: m.name,
          periods: [{ join_date: joinDate, leave_date: null }],
          payment_handles: [],
        },
      },
      null,
    );
  }

  const buildRow = (b: Built, k: number): void => {
    const row = b.row;
    const rate = rates.get(row.currency) as string;
    const foreign = row.currency !== base;
    const rateFields = foreign
      ? { rate, rate_source: 'manual' as const }
      : { rate: SAME_CURRENCY_RATE };
    if (b.transfer !== undefined) {
      const t = b.transfer;
      const baseAmount = foreign ? convertMinor(t.amount, rate, row.currency, base) : t.amount;
      if (baseAmount < 1) {
        blockers.push(
          issue(
            'RATE_TOO_SMALL',
            'A payment is worth less than one minor unit at the given rate',
            row.line,
          ),
        );
        return;
      }
      const payload = {
        from_member_id: memberIdOf(t.from),
        to_member_id: memberIdOf(t.to),
        amount: t.amount,
        currency: row.currency,
        ...rateFields,
        base_amount: baseAmount,
        settled_date: row.date,
        method: 'manual' as const,
        note: null,
      };
      if (validateSettlementRate(payload, base).length > 0) {
        blockers.push(issue('EVENT_INVALID', 'A payment did not pass the core checks', row.line));
        return;
      }
      if (
        push(
          b.entityId,
          { type: 'settlement.created', entity_type: 'settlement', payload },
          row.line,
        )
      ) {
        addBase(payload.from_member_id, baseAmount);
        addBase(payload.to_member_id, -baseAmount);
      }
      return;
    }
    const e = b.expense;
    if (e === undefined) return;
    const payers: Lines[] = [];
    const owed: Lines[] = [];
    for (let i = 0; i < width; i++) {
      const p = e.paid[i] as number;
      const o = e.owed[i] as number;
      if (p !== 0) payers.push({ member_id: memberIdOf(i), amount: p });
      if (o !== 0) owed.push({ member_id: memberIdOf(i), amount: o });
    }
    payers.sort((a, c) => compareMemberIds(a.member_id, c.member_id));
    const { split, shares } = chooseSplit(e.amount, owed);
    rows[k] = { ...(rows[k] as PlannedRow), split: split.method === 'equal' ? 'equal' : 'exact' };
    const converted = convertExpenseLines({
      amount: e.amount,
      currency: row.currency,
      baseCurrency: base,
      rate,
      payers,
      shares,
    });
    const payload: ExpenseCreatedPayload = {
      title: e.title,
      expense_date: row.date,
      category_id: splitwiseCategoryEntityId(row.category) as ExpenseCreatedPayload['category_id'],
      amount: e.amount,
      currency: row.currency,
      rate,
      rate_source: foreign ? 'manual' : 'provider',
      base_amount: converted.base_amount,
      payers: converted.payers as ExpenseCreatedPayload['payers'],
      split,
      shares: converted.shares as ExpenseCreatedPayload['shares'],
      items: [],
      preset_id: null,
      recurring_bill_id: null,
      occurrence_date: null,
      note: null,
    };
    if (validateExpenseInvariants(payload, { baseCurrency: base }).length > 0) {
      blockers.push(issue('EVENT_INVALID', 'An expense did not pass the core checks', row.line));
      return;
    }
    if (push(b.entityId, { type: 'expense.created', entity_type: 'expense', payload }, row.line)) {
      for (const l of converted.payers) addBase(l.member_id, l.base_amount);
      for (const l of converted.shares) addBase(l.member_id, -l.base_amount);
    }
  };
  built.forEach((b, k) => {
    try {
      buildRow(b, k);
    } catch {
      // Core helpers throw on values past the money limits (a huge amount times a large rate).
      blockers.push(
        issue('EVENT_INVALID', 'A row could not be converted into a valid event', b.row.line),
      );
    }
  });

  if (blockers.length > 0) return notReady();

  push(
    batchId,
    {
      type: 'import.committed',
      entity_type: 'batch',
      payload: { source: 'splitwise', file_sha256: options.fileSha256, event_count: events.length },
    },
    null,
  );
  if (blockers.length > 0) return notReady();

  const baseBalances = [...baseTotals.entries()]
    .map(([memberId, v]) => ({ memberId, amount: Number(v) }))
    .sort((a, b) => compareMemberIds(a.memberId, b.memberId));

  return {
    ready: true,
    batchId,
    blockers,
    warnings,
    members,
    rows,
    skipped,
    currencies,
    baseBalances,
    counts: counts(events.length),
    dateRange,
    events,
  };
}
