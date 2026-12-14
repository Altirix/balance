import type { ClientEvent } from '@balance/schema';
import { SAME_CURRENCY_RATE } from '../../fx/limits';
import { normalizeRate } from '../../fx/rate';
import {
  balanceMismatch,
  belowOneMinorUnit,
  currencyCheck,
  hasOwn,
  planMembers,
  rowTitle,
  skippedMemberBlockers,
  startPlan,
} from '../common';
import { issue, type SkipReason } from '../issues';
import type {
  CurrencyCheck,
  ImportPlan,
  PlannedMember,
  SkippedRow,
  SplitwiseImportOptions,
} from '../plan';
import { settleUpCategoryEntityId } from './categories';
import { settleUpRowLines, settleUpRowNets } from './lines';
import type { SettleUpFile, SettleUpRow } from './parse';
import { requiredSettleUpRates, resolveFileRates, type FileRates } from './rates';
import { addTo, finishPlan, type BuiltRow, type PlanIssues } from '../events';

/** Title of an imported expense whose purpose cannot be used as a title. */
export const SETTLEUP_FALLBACK_TITLE = 'Settle Up expense';

/**
 * Inputs of `planSettleUpImport`: the Splitwise options, with these meanings for Settle Up.
 * `mapping` has one entry for each member of `file.members` (the union of names). `rates` holds
 * manual rates (base units for 1 unit); a manual rate for a currency wins over the file's rates
 * for every row in that currency.
 */
export interface SettleUpImportOptions extends SplitwiseImportOptions {
  /** Use the file's own exchange rates where they are valid (default true). */
  readonly useFileRates?: boolean;
}

/** Warnings about the file that need no member or rate. */
function fileWarnings(file: SettleUpFile, out: PlanIssues): void {
  for (const column of file.ignoredColumns) {
    out.warnings.push(
      issue('COLUMN_IGNORED', 'A column is not known and is ignored', null, column),
    );
  }
  const receipts = file.rows.filter((r) => r.hasReceipt).length;
  if (receipts > 0) {
    out.warnings.push(
      issue(
        'RECEIPTS_NOT_IMPORTED',
        `${receipts} rows have a receipt link. Links are not opened and not imported`,
        null,
        file.columns.receipt ?? null,
      ),
    );
  }
}

/** The rates of a plan: manual rates win over the file's own rate of each row. */
interface PlanRates {
  readonly base: string;
  readonly fileRates: FileRates;
  readonly manual: ReadonlyMap<string, string>;
  /** Currencies whose rows need a manual rate. */
  readonly required: ReadonlySet<string>;
}

/** Warnings about the file's own rates. */
function fileRateWarnings(
  file: SettleUpFile,
  fileRates: FileRates,
  useFileRates: boolean,
  out: PlanIssues,
): void {
  if (useFileRates && !fileRates.usable && file.rows.some((r) => r.exchangeRate !== null)) {
    out.warnings.push(
      issue(
        'FILE_RATES_IGNORED',
        'The rates in the file are for another main currency than the group currency, so they are not used',
      ),
    );
  }
  for (const line of fileRates.invalidLines) {
    out.warnings.push(
      issue('FILE_RATE_INVALID', 'An exchange rate in the file is not a usable rate', line),
    );
  }
  for (const line of fileRates.convertedDiffers) {
    out.warnings.push(
      issue(
        'RATE_CONVERTED_DIFFERS',
        'The converted amount in the file does not match its exchange rate; the rate is used',
        line,
      ),
    );
  }
}

/** Reads the file's rates and the manual rates, with their issues. */
function planRates(
  file: SettleUpFile,
  options: SettleUpImportOptions,
  useFileRates: boolean,
  out: PlanIssues,
): PlanRates {
  const base = options.baseCurrency;
  const fileRates = resolveFileRates(file, base, useFileRates);
  fileRateWarnings(file, fileRates, useFileRates, out);
  const fileCurrencies = new Set(file.rows.map((r) => r.currency));
  const manual = new Map<string, string>();
  for (const code of [...fileCurrencies].sort()) {
    if (code === base || !hasOwn(options.rates, code)) continue;
    try {
      manual.set(code, normalizeRate(options.rates[code] as string));
    } catch {
      out.blockers.push(issue('RATE_INVALID', `The rate for ${code} is not a usable decimal rate`));
    }
  }
  const requiredList = requiredSettleUpRates(file, base, useFileRates);
  for (const code of requiredList) {
    if (!hasOwn(options.rates, code)) {
      out.blockers.push(issue('RATE_MISSING', `Rows in ${code} need a rate to the group currency`));
    }
  }
  return { base, fileRates, manual, required: new Set(requiredList) };
}

/** The rate of a row: 1, the manual rate of its currency, or the file's rate of the row. */
function rateOf(rates: PlanRates, row: SettleUpRow): string | undefined {
  return row.currency === rates.base
    ? SAME_CURRENCY_RATE
    : (rates.manual.get(row.currency) ?? rates.fileRates.byLine.get(row.line));
}

/** A row's lines as paid and owed by member index, signed: income rows count negative. */
interface RowAmounts {
  readonly adjusted: boolean;
  readonly paid: number[];
  readonly owed: number[];
  readonly delta: number[];
  readonly amount: number;
}

function rowAmounts(row: SettleUpRow, width: number): RowAmounts | null {
  const lines = settleUpRowLines(row);
  if (lines.total === 0) return null;
  const sign = row.type === 'income' && lines.total > 0 ? -1 : 1;
  const paid = new Array<number>(width).fill(0);
  const owed = new Array<number>(width).fill(0);
  for (const p of lines.paid) paid[p.member] = (paid[p.member] as number) + sign * p.amount;
  for (const o of lines.owed) owed[o.member] = (owed[o.member] as number) + sign * o.amount;
  const delta = paid.map((p, i) => p - (owed[i] as number));
  return { adjusted: lines.adjusted, paid, owed, delta, amount: sign * lines.total };
}

/** What one row plans: the built item, or the reason it is skipped. */
type RowPlan = { built: BuiltRow<SettleUpRow> } | { skip: SkipReason };

/** Everything a row plan reads. */
interface RowContext {
  readonly file: SettleUpFile;
  readonly options: SettleUpImportOptions;
  readonly rates: PlanRates;
  readonly out: PlanIssues;
}

/**
 * A transfer row: one payer and one receiver become a payment. Null when it is imported as an
 * expense instead (with a warning), `ZERO_NET` when a person pays themself.
 */
function transferPlan(ctx: RowContext, row: SettleUpRow, amounts: RowAmounts): RowPlan | null {
  const oneToOne = row.payers.length === 1 && row.participants.length === 1;
  const payer = row.payers[0] as number;
  const receiver = row.participants[0] as number;
  if (oneToOne && payer === receiver) return { skip: 'ZERO_NET' };
  const { amount } = amounts;
  if (!oneToOne) {
    ctx.out.warnings.push(
      issue(
        'PAYMENT_AS_EXPENSE',
        'A transfer is not between two people; it is imported as an expense',
        row.line,
      ),
    );
    return null;
  }
  const t =
    amount > 0
      ? { from: payer, to: receiver, amount }
      : { from: receiver, to: payer, amount: -amount };
  const { rates } = ctx;
  if (belowOneMinorUnit(t.amount, rateOf(rates, row), row.currency, rates.base)) {
    ctx.out.warnings.push(
      issue(
        'PAYMENT_TOO_SMALL',
        'A payment is worth less than one minor unit at the given rate; it is imported as an expense',
        row.line,
      ),
    );
    return null;
  }
  if (amounts.adjusted) {
    ctx.out.warnings.push(
      issue(
        'PAYMENT_AMOUNT_DIFFERS',
        'A transfer split amount differs from its amount; the amount is used',
        row.line,
      ),
    );
  }
  return { built: { row, entityId: ctx.options.nextId(), delta: amounts.delta, transfer: t } };
}

function expenseBuilt(
  ctx: RowContext,
  row: SettleUpRow,
  amounts: RowAmounts,
): BuiltRow<SettleUpRow> {
  if (amounts.adjusted) {
    ctx.out.warnings.push(
      issue(
        'SPLIT_ADJUSTED',
        'The split amounts of a row do not add up to its amount; they were scaled to the amount',
        row.line,
        ctx.file.columns.splitAmounts ?? null,
      ),
    );
  }
  const title = rowTitle(
    {
      raw: row.purpose,
      field: 'purpose',
      fallback: SETTLEUP_FALLBACK_TITLE,
      line: row.line,
      column: ctx.file.columns.purpose ?? null,
    },
    ctx.out,
  );
  const { amount, paid, owed, delta } = amounts;
  return { row, entityId: ctx.options.nextId(), delta, expense: { amount, paid, owed, title } };
}

/** Plans one row that has amounts: a payment, an expense, or a skip. */
function rowPlan(ctx: RowContext, row: SettleUpRow, amounts: RowAmounts): RowPlan {
  const transfer = row.type === 'transfer' ? transferPlan(ctx, row, amounts) : null;
  return transfer ?? { built: expenseBuilt(ctx, row, amounts) };
}

/** The rows of a plan, with the balances the file states and the balances they import. */
interface PlannedRows {
  readonly built: BuiltRow<SettleUpRow>[];
  readonly skipped: SkippedRow[];
  /** Balance change of each member index per currency, straight from the rows. */
  readonly expected: Map<string, bigint[]>;
  /** The same, from the planned items. */
  readonly imported: Map<string, bigint[]>;
  readonly rowCounts: Map<string, number>;
}

function planRows(ctx: RowContext, members: readonly PlannedMember[]): PlannedRows {
  const width = ctx.file.members.length;
  const out: PlannedRows = {
    built: [],
    skipped: [],
    expected: new Map(),
    imported: new Map(),
    rowCounts: new Map(),
  };
  for (const row of ctx.file.rows) {
    addTo(out.expected, row.currency, settleUpRowNets(row, width));
    out.rowCounts.set(row.currency, (out.rowCounts.get(row.currency) ?? 0) + 1);
    const amounts = rowAmounts(row, width);
    const plan: RowPlan = amounts === null ? { skip: 'ZERO_COST' } : rowPlan(ctx, row, amounts);
    if ('skip' in plan) {
      out.skipped.push({ line: row.line, reason: plan.skip });
      continue;
    }
    skippedMemberBlockers(members, plan.built, ctx.out);
    addTo(out.imported, row.currency, plan.built.delta);
    out.built.push(plan.built);
  }
  return out;
}

/** Rate shown for a currency: 1, the manual rate, the first file rate, or null if missing. */
function currencyRate(
  file: SettleUpFile,
  rates: PlanRates,
  code: string,
  out: PlanIssues,
): string | null {
  if (code === rates.base) return SAME_CURRENCY_RATE;
  const typed = rates.manual.get(code);
  if (typed !== undefined) return typed;
  if (rates.required.has(code)) return null;
  const seen = new Set<string>();
  let first: string | null = null;
  for (const row of file.rows) {
    const r = row.currency === code ? rates.fileRates.byLine.get(row.line) : undefined;
    if (r === undefined) continue;
    first ??= r;
    seen.add(r);
  }
  if (seen.size > 1) {
    out.warnings.push(issue('RATES_VARY_BY_ROW', `Rows in ${code} use the file rate of each row`));
  }
  return first;
}

/** The balance table of each currency: the file's nets against the planned items. */
function currencyChecks(
  ctx: RowContext,
  members: readonly PlannedMember[],
  planned: PlannedRows,
  codes: readonly string[],
): CurrencyCheck[] {
  return codes.map((code) =>
    currencyCheck(
      ctx.file.members,
      members,
      {
        code,
        base: ctx.rates.base,
        rate: currencyRate(ctx.file, ctx.rates, code, ctx.out),
        rowCount: planned.rowCounts.get(code) ?? 0,
        columns: planned.expected.get(code),
        imported: planned.imported.get(code),
      },
      ctx.out,
    ),
  );
}

/** Balance change of each member id per currency, from the built events themselves. */
function eventNets(events: readonly ClientEvent[]): Map<string, Map<string, bigint>> {
  const nets = new Map<string, Map<string, bigint>>();
  const add = (currency: string, id: string, v: number): void => {
    const byMember = nets.get(currency) ?? new Map<string, bigint>();
    nets.set(currency, byMember);
    byMember.set(id, (byMember.get(id) ?? 0n) + BigInt(v));
  };
  for (const ev of events) {
    if (ev.type === 'expense.created') {
      for (const p of ev.payload.payers) add(ev.payload.currency, p.member_id, p.amount);
      for (const s of ev.payload.shares) add(ev.payload.currency, s.member_id, -s.amount);
    } else if (ev.type === 'settlement.created') {
      add(ev.payload.currency, ev.payload.from_member_id, ev.payload.amount);
      add(ev.payload.currency, ev.payload.to_member_id, -ev.payload.amount);
    }
  }
  return nets;
}

/** Second balance check, on the built events: each member's nets must equal the file's. */
function eventBalanceCheck(
  file: SettleUpFile,
  members: readonly PlannedMember[],
  planned: PlannedRows,
  codes: readonly string[],
  events: readonly ClientEvent[],
  out: PlanIssues,
): void {
  const fromEvents = eventNets(events);
  for (const code of codes) {
    for (const m of file.members) {
      const id = members[m.index]?.memberId;
      const want = planned.expected.get(code)?.[m.index] ?? 0n;
      const got = id === null || id === undefined ? 0n : (fromEvents.get(code)?.get(id) ?? 0n);
      if (want !== got) out.blockers.push(balanceMismatch(code, m.column));
    }
  }
}

/**
 * Builds the import plan of a parsed Settle Up file (F13, 04 Algorithms section 11). Same
 * `ImportPlan` as `planSplitwiseImport`, so the wizard previews and pushes either one.
 *
 * - Members: the union of names, created, mapped, or skipped (`mapping`).
 * - Expense rows: payers and owed amounts come straight from the file (`settleUpRowLines`);
 *   equal split when our equal split gives the same shares, else exact.
 * - Transfer rows: one payer and one receiver become `settlement.created`; other shapes become
 *   an expense with a warning.
 * - Income rows: a negative expense (section 2.6), so the receiver's balance goes down.
 * - Currencies: base rows have rate 1; other rows use a manual rate for the currency, else the
 *   file's own rate for the row (`resolveFileRates`), always with `rate_source: manual`.
 * - Balance check: for each currency and member, the balance change of the planned events must
 *   equal the nets computed straight from the rows (`settleUpRowNets`), before and after the
 *   events are built.
 * Receipt links are never fetched or stored. Pure and deterministic for a given `nextId`
 * sequence. Never throws on bad input.
 */
export function planSettleUpImport(file: SettleUpFile, options: SettleUpImportOptions): ImportPlan {
  const { out, batchId } = startPlan(file, options);
  const useFileRates = options.useFileRates ?? true;
  fileWarnings(file, out);
  const members = planMembers(file.members, options, out);

  const rates = planRates(file, options, useFileRates, out);
  const ctx: RowContext = { file, options, rates, out };
  const planned = planRows(ctx, members);
  const { built, skipped } = planned;
  const codes = [...planned.rowCounts.keys()].sort();
  const currencies = currencyChecks(ctx, members, planned, codes);

  return finishPlan({
    source: 'settleup',
    options,
    batchId,
    out,
    file,
    members,
    built,
    skipped,
    currencies,
    rateOf: (row) => rateOf(rates, row) as string,
    categoryOf: (row) => settleUpCategoryEntityId(row.category),
    checkEvents: (events) => eventBalanceCheck(file, members, planned, codes, events, out),
  });
}
