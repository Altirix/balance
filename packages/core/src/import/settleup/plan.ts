import { at, defined, ownEntry } from '../../lookup';
import type { ClientEvent } from '@balance/schema';
import { SAME_CURRENCY_RATE } from '../../fx';
import { normalizeRate } from '../../fx';
import { balanceMismatch, currencyCheck, planMembers, startPlan } from '../common';
import { issue, type SkipReason } from '../issues';
import type { CurrencyCheck, ImportPlan, PlannedMember, SplitwiseImportOptions } from '../plan';
import { settleUpCategoryEntityId } from './categories';
import { settleUpRowLines, settleUpRowNets } from './lines';
import type { SettleUpFile, SettleUpRow } from './parse';
import { requiredSettleUpRates, resolveFileRates, type FileRates } from './rates';
import { finishPlan, type PlanIssues } from '../events';
import {
  planRows,
  type PlannedRows,
  type RowLines,
  type RowShape,
  type SourceTexts,
} from '../rows';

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
    const rate = ownEntry(options.rates, code);
    if (code === base || rate === undefined) continue;
    try {
      manual.set(code, normalizeRate(rate));
    } catch {
      out.blockers.push(issue('RATE_INVALID', `The rate for ${code} is not a usable decimal rate`));
    }
  }
  const requiredList = requiredSettleUpRates(file, base, useFileRates);
  for (const code of requiredList) {
    if (ownEntry(options.rates, code) === undefined) {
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

/** What Settle Up calls things in its row warnings. */
const SETTLEUP_TEXTS: SourceTexts = {
  noun: 'member',
  field: 'purpose',
  fallback: SETTLEUP_FALLBACK_TITLE,
  notBetweenTwo: 'A transfer is not between two people; it is imported as an expense',
  amountDiffers: 'A transfer split amount differs from its amount; the amount is used',
  linesAdjusted: {
    code: 'SPLIT_ADJUSTED',
    text: 'The split amounts of a row do not add up to its amount; they were scaled to the amount',
  },
};

/** A row's lines by member index, signed: income rows count negative. Null when the total is 0. */
function rowLines(row: SettleUpRow, width: number): RowLines | null {
  const lines = settleUpRowLines(row);
  if (lines.total === 0) return null;
  const sign = row.type === 'income' && lines.total > 0 ? -1 : 1;
  const paid = new Array<number>(width).fill(0);
  const owed = new Array<number>(width).fill(0);
  for (const p of lines.paid) paid[p.member] = at(paid, p.member) + sign * p.amount;
  for (const o of lines.owed) owed[o.member] = at(owed, o.member) + sign * o.amount;
  return { adjusted: lines.adjusted, paid, owed, amount: sign * lines.total };
}

/**
 * A Settle Up row: its lines, and for a transfer row the transfer when it has one payer and one
 * receiver. A person paying themself changes nothing (`ZERO_NET`).
 */
function settleUpShape(row: SettleUpRow, width: number): RowShape | SkipReason {
  const expense = rowLines(row, width);
  if (expense === null) return 'ZERO_COST';
  if (row.type !== 'transfer') return { expense };
  if (row.payers.length !== 1 || row.participants.length !== 1) return { expense, transfer: null };
  const payer = at(row.payers, 0);
  const receiver = at(row.participants, 0);
  if (payer === receiver) return 'ZERO_NET';
  const { amount, adjusted } = expense;
  const transfer =
    amount > 0
      ? { from: payer, to: receiver, amount, adjusted }
      : { from: receiver, to: payer, amount: -amount, adjusted };
  return { expense, transfer };
}

interface RowContext {
  readonly file: SettleUpFile;
  readonly rates: PlanRates;
  readonly out: PlanIssues;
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
  planned: PlannedRows<SettleUpRow>,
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
  planned: PlannedRows<SettleUpRow>,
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
  const ctx: RowContext = { file, rates, out };
  const width = file.members.length;
  const planned = planRows(
    file.rows,
    {
      ...SETTLEUP_TEXTS,
      width,
      titleColumn: file.columns.purpose ?? null,
      adjustedColumn: file.columns.splitAmounts ?? null,
      read: (row) => settleUpShape(row, width),
      nets: (row) => settleUpRowNets(row, width),
      title: (row) => row.purpose,
      rateOf: (row) => rateOf(rates, row),
    },
    members,
    options,
    out,
  );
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
    rateOf: (row) => defined(rateOf(rates, row), `${row.currency} rate`),
    categoryOf: (row) => settleUpCategoryEntityId(row.category),
    checkEvents: (events) => eventBalanceCheck(file, members, planned, codes, events, out),
  });
}
