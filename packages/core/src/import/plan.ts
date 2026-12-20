import { defined, ownEntry } from '../lookup';
import type { ClientEvent } from '@balance/schema';
import { SAME_CURRENCY_RATE, normalizeRate } from '../fx';
import type { PlannedRepeat, RepeatChoice } from './bills';
import { splitwiseCategoryEntityId } from './categories';
import { currencyCheck, normalName, planMembers, startPlan } from './common';
import { finishPlan, type PlanIssues } from './events';
import {
  issue,
  type BlockerCode,
  type ImportIssue,
  type SkipReason,
  type WarningCode,
} from './issues';
import { rebuildExpense, rebuildTransfer } from './rebuild';
import { planRows, type RowShape } from './rows';
import type { SplitwiseFile, SplitwiseRow } from './splitwise';

/** What to do with one source member: add it, use a group member, or leave it out (no amounts). */
export type MemberMapping =
  | { readonly kind: 'new'; readonly name: string }
  | { readonly kind: 'existing'; readonly memberId: string }
  | { readonly kind: 'skip' };

export interface ExistingMember {
  readonly id: string;
  readonly name: string;
  readonly archived?: boolean;
}

export interface SplitwiseImportOptions {
  readonly groupId: string;
  readonly baseCurrency: string;
  /** Every event is written as this member (D29). */
  readonly authorMemberId: string;
  readonly deviceId: string;
  /** `client_ts` of every event. */
  readonly clientTs: string;
  readonly existingMembers: readonly ExistingMember[];
  /** One entry for each source member, in order. */
  readonly mapping: readonly MemberMapping[];
  /** Manual rate (base units for 1 unit, 04 Algorithms section 10.5) by currency code. */
  readonly rates: Readonly<Record<string, string>>;
  /** Choices of the "Repeat bills" step; series not named keep what was found. */
  readonly repeats?: readonly RepeatChoice[];
  /** Hex SHA-256 of the file, for `import.committed`. */
  readonly fileSha256: string;
  /** UUIDv7 source, taken in a fixed order (batch, new members, rows, events): same IDs, same plan. */
  readonly nextId: () => string;
}

/** One source member and what the import does with it. */
export interface PlannedMember {
  readonly index: number;
  readonly column: number;
  readonly sourceName: string;
  readonly action: 'create' | 'map' | 'skip';
  /** Null when skipped or when the mapping is invalid. */
  readonly memberId: string | null;
  readonly name: string | null;
}

/** One row that becomes an event; `amount` in minor units of `currency`. */
export interface PlannedRow {
  readonly line: number;
  readonly kind: 'expense' | 'settlement';
  readonly entityId: string;
  readonly date: string;
  readonly currency: string;
  readonly amount: number;
  readonly split: 'equal' | 'exact' | null;
}

export interface SkippedRow {
  readonly line: number;
  readonly reason: SkipReason;
}

/** Balance check of one member in one currency, in minor units of that currency. */
interface MemberBalanceCheck {
  readonly index: number;
  readonly name: string;
  readonly memberId: string | null;
  /** The "Total balance" row; null when the file has none for the currency. */
  readonly totalRow: number | null;
  /** Sum over the rows that were read. */
  readonly columnSum: number;
  /** Balance change of the planned events. */
  readonly imported: number;
  readonly matches: boolean;
}

export interface CurrencyCheck {
  readonly currency: string;
  readonly isBase: boolean;
  /** "1" for the base currency, the rate used, or null if missing. */
  readonly rate: string | null;
  readonly rowCount: number;
  readonly totalRowPresent: boolean;
  readonly members: readonly MemberBalanceCheck[];
  readonly matches: boolean;
}

export interface ImportCounts {
  readonly rows: number;
  /** Repeat series kept as recurring bills, and the expense rows that become their runs. */
  readonly recurringBills: number;
  readonly runs: number;
  readonly expenses: number;
  readonly settlements: number;
  readonly skipped: number;
  readonly rowErrors: number;
  readonly membersCreated: number;
  readonly membersMapped: number;
  readonly membersSkipped: number;
  /** Events of the batch, the commit included; 0 when not ready. */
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
  /** Base currency balance change of each member; null when not ready. */
  readonly baseBalances: readonly { readonly memberId: string; readonly amount: number }[] | null;
  readonly counts: ImportCounts;
  readonly repeats: readonly PlannedRepeat[];
  readonly dateRange: { readonly from: string; readonly to: string } | null;
  /**
   * `member.added`, the repeat bills, the rows in file order, then `import.committed`, all with
   * `batch_id` and checked with `ClientEvent` and the core invariants. Empty when not ready.
   */
  readonly events: readonly ClientEvent[];
}

/**
 * First mapping: a source name that equals, case and spaces ignored, the name of exactly one
 * active member and is unique in the file maps to that member; any other becomes a new member.
 */
export function suggestMemberMapping(
  file: { readonly members: readonly { readonly name: string }[] },
  existing: readonly ExistingMember[],
): MemberMapping[] {
  const count = <T>(items: readonly T[], key: (item: T) => string) => {
    const map = new Map<string, T[]>();
    for (const item of items) map.set(key(item), [...(map.get(key(item)) ?? []), item]);
    return map;
  };
  const inFile = count(file.members, (m) => normalName(m.name));
  const byName = count(
    existing.filter((e) => e.archived !== true),
    (e) => normalName(e.name),
  );
  return file.members.map((m): MemberMapping => {
    const key = normalName(m.name);
    const matches = byName.get(key);
    if (inFile.get(key)?.length === 1 && matches?.length === 1 && matches[0] !== undefined) {
      return { kind: 'existing', memberId: matches[0].id };
    }
    return { kind: 'new', name: m.name };
  });
}

/** Indexes of the source members mapped to an existing member that another one also takes. */
export function mappedTwice(mapping: readonly MemberMapping[]): ReadonlySet<number> {
  const indexes = new Map<string, number[]>();
  mapping.forEach((m, index) => {
    if (m.kind === 'existing') indexes.set(m.memberId, [...(indexes.get(m.memberId) ?? []), index]);
  });
  return new Set([...indexes.values()].filter((list) => list.length > 1).flat());
}

/** Currencies of the file rows other than the base currency, in code order: each needs a rate. */
export function requiredRates(file: Pick<SplitwiseFile, 'rows'>, baseCurrency: string): string[] {
  const codes = new Set(file.rows.map((r) => r.currency));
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
    const rate = ownEntry(options.rates, code);
    if (rate === undefined) {
      out.blockers.push(issue('RATE_MISSING', `Rows in ${code} need a rate to the group currency`));
      continue;
    }
    try {
      rates.set(code, normalizeRate(rate));
    } catch {
      out.blockers.push(issue('RATE_INVALID', `The rate for ${code} is not a usable decimal rate`));
    }
  }
  return rates;
}

/** A Splitwise row: lines rebuilt from its nets, and a transfer for a payment row. */
function splitwiseShape(row: SplitwiseRow): RowShape {
  const rebuilt = rebuildExpense(row.cost, row.nets);
  const expense = rebuilt.kind === 'none' ? rebuilt.reason : rebuilt;
  if (row.kind !== 'payment') return { expense };
  const t = rebuildTransfer(row.nets);
  return { expense, transfer: t && { ...t, adjusted: Math.abs(row.cost) !== t.amount } };
}

/**
 * The import plan of a parsed Splitwise file (F13, 04 Algorithms section 10):
 * - Members: each column is created, mapped to a group member, or skipped (`mapping`).
 * - Rows: an expense gets payers and shares rebuilt from the nets (`rebuildExpense`); a clean
 *   payment becomes a settlement (`rebuildTransfer`); a row that changes no balance is skipped.
 * - Currencies: rows keep their currency; other currencies use the manual rate (`rate_source:
 *   manual`) and the core conversion (section 4.3).
 * - Balance check: for each currency and column, the imported change must equal the column sum,
 *   and that sum the "Total balance" row.
 * Any blocker makes `ready` false and `events` empty; the rest still fills the preview.
 * Deterministic for a `nextId` sequence; never throws on bad input.
 */
export function planSplitwiseImport(
  file: SplitwiseFile,
  options: SplitwiseImportOptions,
): ImportPlan {
  const { out, batchId } = startPlan(file, options);
  const members = planMembers(file.members, options, out, 'column');
  const rates = splitwiseRates(file, options, out);
  const rows = planRows(
    file.rows,
    {
      noun: 'column',
      field: 'description',
      fallback: 'Splitwise expense',
      notBetweenTwo: 'A payment row is not between two members; it is imported as an expense',
      amountDiffers: 'A payment cost differs from its member amounts; the member amounts are used',
      linesAdjusted: {
        code: 'AMOUNT_ADJUSTED',
        text: 'A row cost is smaller than its member amounts; the expense amount was raised to match them',
      },
      width: file.members.length,
      titleColumn: 2,
      adjustedColumn: null,
      read: splitwiseShape,
      nets: (row) => row.nets,
      title: (row) => row.description,
      rateOf: (row) => rates.get(row.currency),
    },
    members,
    options,
    out,
  );
  const totals = new Map(file.totals.map((t) => [t.currency, t]));
  const codes = [...new Set([...rows.rowCounts.keys(), ...totals.keys()])].sort();
  const currencies = codes.map((code) => {
    const total = totals.get(code);
    if (total === undefined) {
      out.warnings.push(issue('TOTAL_MISSING', `The file has no total balance row for ${code}`));
    }
    const sums = {
      code,
      base: options.baseCurrency,
      rate: rates.get(code) ?? null,
      rowCount: rows.rowCounts.get(code) ?? 0,
      columns: rows.expected.get(code),
      imported: rows.imported.get(code),
      total,
    };
    return currencyCheck(file.members, members, sums, out);
  });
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
    rateOf: (row) => defined(rates.get(row.currency), `${row.currency} rate`),
    categoryOf: (row) => splitwiseCategoryEntityId(row.category),
  });
}
