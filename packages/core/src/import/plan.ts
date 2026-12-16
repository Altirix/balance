import { MAX_TITLE_LENGTH, type ClientEvent } from '@balance/schema';
import { convertMinor } from '../fx/convert';
import { SAME_CURRENCY_RATE } from '../fx/limits';
import { normalizeRate } from '../fx/rate';
import { splitwiseCategoryEntityId } from './categories';
import { cleanLabel, hasOwn, normalName, planMembers, validImportContext } from './common';
import { addTo, finishPlan, type BuiltRow, type PlanIssues } from './events';
import {
  issue,
  type BlockerCode,
  type ImportIssue,
  type SkipReason,
  type WarningCode,
} from './issues';
import { rebuildExpense, rebuildTransfer } from './rebuild';
import type { SplitwiseFile, SplitwiseRow } from './splitwise';

export { IMPORT_EVENT_SCHEMA_VERSION } from './events';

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

/** The rate of each currency of the file: 1 for the base currency, else the manual rate. */
function splitwiseRates(
  file: SplitwiseFile,
  options: SplitwiseImportOptions,
  out: PlanIssues,
): Map<string, string> {
  const rates = new Map<string, string>([[options.baseCurrency, SAME_CURRENCY_RATE]]);
  for (const code of requiredRates(file, options.baseCurrency)) {
    if (!hasOwn(options.rates, code)) {
      out.blockers.push(issue('RATE_MISSING', `Rows in ${code} need a rate to the group currency`));
      continue;
    }
    try {
      rates.set(code, normalizeRate(options.rates[code] as string));
    } catch {
      out.blockers.push(issue('RATE_INVALID', `The rate for ${code} is not a usable decimal rate`));
    }
  }
  return rates;
}

/** Everything a row plan reads. */
interface RowContext {
  readonly file: SplitwiseFile;
  readonly options: SplitwiseImportOptions;
  readonly rates: ReadonlyMap<string, string>;
  readonly out: PlanIssues;
}

type Built = BuiltRow<SplitwiseRow>;

/** A settlement needs a base amount of 1 or more; a tiny foreign payment would have 0. */
function worthLessThanOneUnit(ctx: RowContext, amount: number, currency: string): boolean {
  const base = ctx.options.baseCurrency;
  const rate = ctx.rates.get(currency);
  if (currency === base || rate === undefined) return false;
  try {
    return convertMinor(amount, rate, currency, base) < 1;
  } catch {
    return false;
  }
}

/** A clean payment row as a payment. Null when it is imported as an expense (with a warning). */
function paymentBuilt(ctx: RowContext, row: SplitwiseRow): Built | null {
  const t = rebuildTransfer(row.nets);
  if (t === null) {
    ctx.out.warnings.push(
      issue(
        'PAYMENT_AS_EXPENSE',
        'A payment row is not between two members; it is imported as an expense',
        row.line,
      ),
    );
    return null;
  }
  if (worthLessThanOneUnit(ctx, t.amount, row.currency)) {
    ctx.out.warnings.push(
      issue(
        'PAYMENT_TOO_SMALL',
        'A payment is worth less than one minor unit at the given rate; it is imported as an expense',
        row.line,
      ),
    );
    return null;
  }
  if (Math.abs(row.cost) !== t.amount) {
    ctx.out.warnings.push(
      issue(
        'PAYMENT_AMOUNT_DIFFERS',
        'A payment cost differs from its member amounts; the member amounts are used',
        row.line,
      ),
    );
  }
  const delta = new Array<number>(ctx.file.members.length).fill(0);
  delta[t.from] = t.amount;
  delta[t.to] = -t.amount;
  return { row, entityId: ctx.options.nextId(), delta, transfer: t };
}

/** The title of an expense row, with a warning when its description was replaced or shortened. */
function rowTitle(ctx: RowContext, row: SplitwiseRow): string {
  const title = cleanLabel(row.description, MAX_TITLE_LENGTH);
  if (title === null) {
    ctx.out.warnings.push(
      issue(
        'TITLE_REPLACED',
        'A description could not be used as a title and was replaced',
        row.line,
        2,
      ),
    );
  } else if (title.shortened) {
    ctx.out.warnings.push(
      issue(
        'TITLE_SHORTENED',
        'A description was shortened to the title length limit',
        row.line,
        2,
      ),
    );
  }
  return title?.text ?? IMPORT_FALLBACK_TITLE;
}

/** An expense row rebuilt from its nets, or the reason it is skipped. */
function expenseBuilt(ctx: RowContext, row: SplitwiseRow): Built | SkipReason {
  const r = rebuildExpense(row.cost, row.nets);
  if (r.kind === 'none') return r.reason;
  if (r.adjusted) {
    ctx.out.warnings.push(
      issue(
        'AMOUNT_ADJUSTED',
        'A row cost is smaller than its member amounts; the expense amount was raised to match them',
        row.line,
      ),
    );
  }
  const title = rowTitle(ctx, row);
  const delta = r.paid.map((p, i) => p - (r.owed[i] as number));
  return {
    row,
    entityId: ctx.options.nextId(),
    delta,
    expense: { amount: r.amount, paid: r.paid, owed: r.owed, title },
  };
}

/** A skipped column must have no amounts in a planned row. */
function skippedColumnBlockers(
  members: readonly PlannedMember[],
  item: Built,
  out: PlanIssues,
): void {
  item.delta.forEach((d, i) => {
    const touched =
      d !== 0 || (item.expense?.paid[i] ?? 0) !== 0 || (item.expense?.owed[i] ?? 0) !== 0;
    if (touched && members[i]?.action === 'skip') {
      out.blockers.push(
        issue(
          'SKIPPED_MEMBER_HAS_AMOUNTS',
          'A skipped member column has amounts',
          item.row.line,
          members[i]?.column ?? null,
        ),
      );
    }
  });
}

/** The rows of a plan, with the column sums of the file and the balances they import. */
interface SplitwiseRows {
  readonly built: Built[];
  readonly skipped: SkippedRow[];
  readonly columnSums: Map<string, bigint[]>;
  readonly imported: Map<string, bigint[]>;
  readonly rowCounts: Map<string, number>;
}

function planSplitwiseRows(ctx: RowContext, members: readonly PlannedMember[]): SplitwiseRows {
  const out: SplitwiseRows = {
    built: [],
    skipped: [],
    columnSums: new Map(),
    imported: new Map(),
    rowCounts: new Map(),
  };
  for (const row of ctx.file.rows) {
    addTo(out.columnSums, row.currency, row.nets);
    out.rowCounts.set(row.currency, (out.rowCounts.get(row.currency) ?? 0) + 1);
    const payment = row.kind === 'payment' ? paymentBuilt(ctx, row) : null;
    const item = payment ?? expenseBuilt(ctx, row);
    if (typeof item === 'string') {
      out.skipped.push({ line: row.line, reason: item });
      continue;
    }
    skippedColumnBlockers(members, item, ctx.out);
    addTo(out.imported, row.currency, item.delta);
    out.built.push(item);
  }
  return out;
}

/** One member's line of a currency table, with its blockers. */
function memberCheck(
  m: SplitwiseFile['members'][number],
  members: readonly PlannedMember[],
  code: string,
  sums: {
    columns: readonly bigint[] | undefined;
    imported: readonly bigint[] | undefined;
    total: SplitwiseFile['totals'][number] | undefined;
  },
  out: PlanIssues,
): MemberBalanceCheck {
  const { total } = sums;
  const columnSum = Number(sums.columns?.[m.index] ?? 0n);
  const value = Number(sums.imported?.[m.index] ?? 0n);
  const totalRow = total === undefined ? null : (total.balances[m.index] as number);
  if (totalRow !== null && totalRow !== columnSum) {
    out.blockers.push(
      issue(
        'TOTAL_MISMATCH',
        `The ${code} rows of a member do not add up to the total balance row`,
        total?.line ?? null,
        m.column,
      ),
    );
  }
  if (value !== columnSum) {
    out.blockers.push(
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
    matches: value === columnSum && (totalRow === null || totalRow === columnSum),
  };
}

/**
 * The balance table of each currency: for each column, the imported balance change must equal
 * the column sum, and the column sum must equal the "Total balance" row.
 */
function splitwiseCurrencyChecks(
  file: SplitwiseFile,
  members: readonly PlannedMember[],
  rates: ReadonlyMap<string, string>,
  rows: SplitwiseRows,
  out: PlanIssues,
  base: string,
): CurrencyCheck[] {
  const totals = new Map(file.totals.map((t) => [t.currency, t]));
  const codes = [...new Set([...rows.rowCounts.keys(), ...totals.keys()])].sort();
  return codes.map((code) => {
    const total = totals.get(code);
    if (total === undefined) {
      out.warnings.push(issue('TOTAL_MISSING', `The file has no total balance row for ${code}`));
    }
    const sums = { columns: rows.columnSums.get(code), imported: rows.imported.get(code), total };
    const checks = file.members.map((m) => memberCheck(m, members, code, sums, out));
    return {
      currency: code,
      isBase: code === base,
      rate: rates.get(code) ?? null,
      rowCount: rows.rowCounts.get(code) ?? 0,
      totalRowPresent: total !== undefined,
      members: checks,
      matches: checks.every((c) => c.matches),
    };
  });
}

/**
 * Builds the import plan of a parsed Splitwise file (F13, 04 Algorithms section 10).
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

  const planned = planMembers(
    file.members,
    options.mapping,
    options.existingMembers,
    () => options.nextId(),
    'column',
  );
  const members = planned.members;
  out.blockers.push(...planned.blockers);
  out.warnings.push(...planned.warnings);

  const rates = splitwiseRates(file, options, out);
  const rows = planSplitwiseRows({ file, options, rates, out }, members);
  const currencies = splitwiseCurrencyChecks(file, members, rates, rows, out, options.baseCurrency);
  return finishPlan({
    source: 'splitwise',
    options,
    batchId,
    out,
    file,
    members,
    built: rows.built,
    skipped: rows.skipped,
    currencies,
    rateOf: (row) => rates.get(row.currency) as string,
    categoryOf: (row) => splitwiseCategoryEntityId(row.category),
  });
}
