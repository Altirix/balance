import { at, defined, ownEntry } from '../../lookup';
import type { ClientEvent } from '@balance/schema';
import { SAME_CURRENCY_RATE, normalizeRate } from '../../fx';
import { settleUpCategoryEntityId } from '../categories';
import { balanceMismatch, currencyCheck, planMembers, startPlan } from '../common';
import { finishPlan, type PlanIssues } from '../events';
import { issue, type SkipReason } from '../issues';
import type { ImportPlan, PlannedMember, SplitwiseImportOptions } from '../plan';
import { planRows, type PlannedRows, type RowLines, type RowShape } from '../rows';
import { settleUpRowLines, settleUpRowNets } from './lines';
import type { SettleUpFile, SettleUpRow } from './parse';
import { requiredSettleUpRates, resolveFileRates, type FileRates } from './rates';

/**
 * `mapping` has one entry for each name of the file. A manual rate (`rates`) wins over the file's
 * rates for every row in its currency.
 */
export interface SettleUpImportOptions extends SplitwiseImportOptions {
  /** Use the file's own exchange rates where they are valid (default true). */
  readonly useFileRates?: boolean;
}

/** Warnings about the columns and receipts, which need no member or rate. */
function fileWarnings(file: SettleUpFile, out: PlanIssues): void {
  for (const column of file.ignoredColumns) {
    out.warnings.push(
      issue('COLUMN_IGNORED', 'A column is not known and is ignored', null, column),
    );
  }
  const receipts = file.rows.filter((r) => r.hasReceipt).length;
  if (receipts > 0) {
    const text = `${receipts} rows have a receipt link. Links are not opened and not imported`;
    out.warnings.push(issue('RECEIPTS_NOT_IMPORTED', text, null, file.columns.receipt ?? null));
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

function planRates(
  file: SettleUpFile,
  options: SettleUpImportOptions,
  useFileRates: boolean,
  out: PlanIssues,
): PlanRates {
  const base = options.baseCurrency;
  const fileRates = resolveFileRates(file, base, useFileRates);
  const warn = out.warnings;
  if (useFileRates && !fileRates.usable && file.rows.some((r) => r.exchangeRate !== null)) {
    const text =
      'The rates in the file are for another main currency than the group currency, so they are not used';
    warn.push(issue('FILE_RATES_IGNORED', text));
  }
  for (const line of fileRates.invalidLines) {
    warn.push(
      issue('FILE_RATE_INVALID', 'An exchange rate in the file is not a usable rate', line),
    );
  }
  for (const line of fileRates.convertedDiffers) {
    const text =
      'The converted amount in the file does not match its exchange rate; the rate is used';
    warn.push(issue('RATE_CONVERTED_DIFFERS', text, line));
  }
  const manual = new Map<string, string>();
  for (const code of [...new Set(file.rows.map((r) => r.currency))].sort()) {
    const rate = ownEntry(options.rates, code);
    if (code === base || rate === undefined) continue;
    try {
      manual.set(code, normalizeRate(rate));
    } catch {
      out.blockers.push(issue('RATE_INVALID', `The rate for ${code} is not a usable decimal rate`));
    }
  }
  const required = requiredSettleUpRates(file, base, useFileRates);
  for (const code of required) {
    if (ownEntry(options.rates, code) === undefined) {
      out.blockers.push(issue('RATE_MISSING', `Rows in ${code} need a rate to the group currency`));
    }
  }
  return { base, fileRates, manual, required: new Set(required) };
}

/** The rate of a row: 1, the manual rate of its currency, or the file's rate of the row. */
function rateOf(rates: PlanRates, row: SettleUpRow): string | undefined {
  return row.currency === rates.base
    ? SAME_CURRENCY_RATE
    : (rates.manual.get(row.currency) ?? rates.fileRates.byLine.get(row.line));
}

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
 * A row's lines, and for a transfer row the transfer when it has one payer and one receiver. A
 * person paying themself changes nothing (`ZERO_NET`).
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
  const seen = file.rows.flatMap((row) => {
    const r = row.currency === code ? rates.fileRates.byLine.get(row.line) : undefined;
    return r === undefined ? [] : [r];
  });
  if (new Set(seen).size > 1) {
    out.warnings.push(issue('RATES_VARY_BY_ROW', `Rows in ${code} use the file rate of each row`));
  }
  return seen[0] ?? null;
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
  const nets = new Map<string, bigint>();
  const add = (currency: string, id: string, v: number) => {
    const key = `${currency}:${id}`;
    nets.set(key, (nets.get(key) ?? 0n) + BigInt(v));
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
  for (const code of codes) {
    for (const m of file.members) {
      const id = members[m.index]?.memberId ?? null;
      const want = planned.expected.get(code)?.[m.index] ?? 0n;
      const got = id === null ? 0n : (nets.get(`${code}:${id}`) ?? 0n);
      if (want !== got) out.blockers.push(balanceMismatch(code, m.column));
    }
  }
}

/**
 * The import plan of a parsed Settle Up file (F13, 04 Algorithms section 11), the same
 * `ImportPlan` as `planSplitwiseImport`:
 * - Expense rows: payers and owed amounts straight from the file (`settleUpRowLines`).
 * - Transfer rows: one payer and one receiver become `settlement.created`, other shapes an expense.
 * - Income rows: a negative expense (section 2.6), so the receiver's balance goes down.
 * - Other currencies: a manual rate, else the file's own rate for the row (`resolveFileRates`).
 * - Balance check: the plan's and then the events' balance changes must equal the nets computed
 *   straight from the rows (`settleUpRowNets`).
 * Receipt links are never fetched or stored. Deterministic for a `nextId` sequence; never throws.
 */
export function planSettleUpImport(file: SettleUpFile, options: SettleUpImportOptions): ImportPlan {
  const { out, batchId } = startPlan(file, options);
  fileWarnings(file, out);
  const members = planMembers(file.members, options, out);
  const rates = planRates(file, options, options.useFileRates ?? true, out);
  const width = file.members.length;
  const planned = planRows(
    file.rows,
    {
      noun: 'member',
      field: 'purpose',
      fallback: 'Settle Up expense',
      notBetweenTwo: 'A transfer is not between two people; it is imported as an expense',
      amountDiffers: 'A transfer split amount differs from its amount; the amount is used',
      linesAdjusted: {
        code: 'SPLIT_ADJUSTED',
        text: 'The split amounts of a row do not add up to its amount; they were scaled to the amount',
      },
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
  const codes = [...planned.rowCounts.keys()].sort();
  const currencies = codes.map((code) =>
    currencyCheck(
      file.members,
      members,
      {
        code,
        base: rates.base,
        rate: currencyRate(file, rates, code, out),
        rowCount: planned.rowCounts.get(code) ?? 0,
        columns: planned.expected.get(code),
        imported: planned.imported.get(code),
      },
      out,
    ),
  );
  return finishPlan({
    source: 'settleup',
    options,
    batchId,
    out,
    file,
    members,
    built: planned.built,
    skipped: planned.skipped,
    currencies,
    rateOf: (row) => defined(rateOf(rates, row), `${row.currency} rate`),
    categoryOf: (row) => settleUpCategoryEntityId(row.category),
    checkEvents: (events) => eventBalanceCheck(file, members, planned, codes, events, out),
  });
}
