import { ClientEvent, MAX_TITLE_LENGTH, type ExpenseCreatedPayload } from '@balance/schema';
import { convertMinor } from '../../fx/convert';
import { convertExpenseLines } from '../../fx/lines';
import { SAME_CURRENCY_RATE } from '../../fx/limits';
import { normalizeRate } from '../../fx/rate';
import { compareMemberIds } from '../../money/allocate';
import { validateExpenseInvariants, validateSettlementRate } from '../../projection/invariants';
import {
  chooseSplit,
  cleanLabel,
  hasOwn,
  planMembers,
  validImportContext,
  type MemberLine,
} from '../common';
import {
  issue,
  type BlockerCode,
  type ImportIssue,
  type SkipReason,
  type WarningCode,
} from '../issues';
import {
  IMPORT_EVENT_SCHEMA_VERSION,
  type CurrencyCheck,
  type ImportCounts,
  type ImportPlan,
  type MemberBalanceCheck,
  type PlannedMember,
  type PlannedRow,
  type SkippedRow,
  type SplitwiseImportOptions,
} from '../plan';
import { settleUpCategoryEntityId } from './categories';
import { settleUpRowLines, settleUpRowNets } from './lines';
import type { SettleUpFile, SettleUpRow } from './parse';
import { requiredSettleUpRates, resolveFileRates, type FileRates } from './rates';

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

interface Built {
  readonly row: SettleUpRow;
  readonly entityId: string;
  /** Balance change of each member index, in row currency. */
  readonly delta: readonly number[];
  readonly expense?: {
    readonly amount: number;
    readonly paid: readonly number[];
    readonly owed: readonly number[];
    readonly title: string;
  };
  readonly transfer?: { readonly from: number; readonly to: number; readonly amount: number };
}

function addTo(map: Map<string, bigint[]>, currency: string, values: readonly (number | bigint)[]) {
  let sums = map.get(currency);
  if (sums === undefined) {
    sums = values.map(() => 0n);
    map.set(currency, sums);
  }
  values.forEach((v, i) => {
    sums[i] = (sums[i] as bigint) + BigInt(v);
  });
}

/** The blockers and warnings of a plan, in the order they are found. */
interface Issues {
  readonly blockers: ImportIssue<BlockerCode>[];
  readonly warnings: ImportIssue<WarningCode>[];
}

/** Issues of the file and options that need no member or rate. */
function fileIssues(file: SettleUpFile, options: SettleUpImportOptions, out: Issues): void {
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
  out: Issues,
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
  out: Issues,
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

function worthLessThanOneUnit(rates: PlanRates, amount: number, row: SettleUpRow): boolean {
  const rate = rateOf(rates, row);
  if (row.currency === rates.base || rate === undefined) return false;
  try {
    return convertMinor(amount, rate, row.currency, rates.base) < 1;
  } catch {
    return false;
  }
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
type RowPlan = { built: Built } | { skip: SkipReason };

/** Everything a row plan reads. */
interface RowContext {
  readonly file: SettleUpFile;
  readonly options: SettleUpImportOptions;
  readonly rates: PlanRates;
  readonly out: Issues;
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
  if (worthLessThanOneUnit(ctx.rates, t.amount, row)) {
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

/** The title of an expense row, with a warning when its purpose was replaced or shortened. */
function rowTitle(ctx: RowContext, row: SettleUpRow): string {
  const purposeColumn = ctx.file.columns.purpose ?? null;
  const title = cleanLabel(row.purpose, MAX_TITLE_LENGTH);
  if (title === null && purposeColumn !== null) {
    ctx.out.warnings.push(
      issue(
        'TITLE_REPLACED',
        'A purpose could not be used as a title and was replaced',
        row.line,
        purposeColumn,
      ),
    );
  } else if (title?.shortened === true) {
    ctx.out.warnings.push(
      issue(
        'TITLE_SHORTENED',
        'A purpose was shortened to the title length limit',
        row.line,
        purposeColumn,
      ),
    );
  }
  return title?.text ?? SETTLEUP_FALLBACK_TITLE;
}

function expenseBuilt(ctx: RowContext, row: SettleUpRow, amounts: RowAmounts): Built {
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
  const title = rowTitle(ctx, row);
  const { amount, paid, owed, delta } = amounts;
  return { row, entityId: ctx.options.nextId(), delta, expense: { amount, paid, owed, title } };
}

/** Plans one row that has amounts: a payment, an expense, or a skip. */
function rowPlan(ctx: RowContext, row: SettleUpRow, amounts: RowAmounts): RowPlan {
  const transfer = row.type === 'transfer' ? transferPlan(ctx, row, amounts) : null;
  return transfer ?? { built: expenseBuilt(ctx, row, amounts) };
}

/** A skipped member must have no amounts in a planned row. */
function skippedMemberBlockers(
  members: readonly PlannedMember[],
  line: number,
  amounts: RowAmounts,
  out: Issues,
): void {
  amounts.paid.forEach((p, i) => {
    const touched = p !== 0 || amounts.owed[i] !== 0;
    if (touched && members[i]?.action === 'skip') {
      out.blockers.push(
        issue(
          'SKIPPED_MEMBER_HAS_AMOUNTS',
          'A skipped member has amounts',
          line,
          members[i]?.column ?? null,
        ),
      );
    }
  });
}

/** The rows of a plan, with the balances the file states and the balances they import. */
interface PlannedRows {
  readonly built: Built[];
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
    skippedMemberBlockers(members, row.line, amounts as RowAmounts, ctx.out);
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
  out: Issues,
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

function balanceMismatch(code: string, column: number | null): ImportIssue<BlockerCode> {
  return issue(
    'BALANCE_MISMATCH',
    `The imported ${code} balance of a member differs from the file`,
    null,
    column,
  );
}

/** The balance table of each currency: the file's nets against the planned items. */
function currencyChecks(
  ctx: RowContext,
  members: readonly PlannedMember[],
  planned: PlannedRows,
  codes: readonly string[],
): CurrencyCheck[] {
  return codes.map((code) => {
    const rate = currencyRate(ctx.file, ctx.rates, code, ctx.out);
    const want = planned.expected.get(code);
    const got = planned.imported.get(code);
    const checks = ctx.file.members.map((m): MemberBalanceCheck => {
      const columnSum = Number(want?.[m.index] ?? 0n);
      const value = Number(got?.[m.index] ?? 0n);
      if (value !== columnSum) ctx.out.blockers.push(balanceMismatch(code, m.column));
      return {
        index: m.index,
        name: m.name,
        memberId: members[m.index]?.memberId ?? null,
        totalRow: null,
        columnSum,
        imported: value,
        matches: value === columnSum,
      };
    });
    return {
      currency: code,
      isBase: code === ctx.rates.base,
      rate,
      rowCount: planned.rowCounts.get(code) ?? 0,
      totalRowPresent: false,
      members: checks,
      matches: checks.every((c) => c.matches),
    };
  });
}

/** Collects the events of a plan, each checked against the event schema. */
class EventSink {
  readonly events: ClientEvent[] = [];
  /** Base currency balance change of each member id. */
  readonly baseTotals = new Map<string, bigint>();

  constructor(
    private readonly options: SettleUpImportOptions,
    private readonly batchId: string,
    private readonly out: Issues,
  ) {}

  addBase(id: string, v: number): void {
    this.baseTotals.set(id, (this.baseTotals.get(id) ?? 0n) + BigInt(v));
  }

  push(entityId: string, body: object, line: number | null): boolean {
    const o = this.options;
    const parsed = ClientEvent.safeParse({
      id: o.nextId(),
      group_id: o.groupId,
      entity_id: entityId,
      base_version: 0,
      author_kind: 'member',
      author_member_id: o.authorMemberId,
      device_id: o.deviceId,
      batch_id: this.batchId,
      client_ts: o.clientTs,
      schema_version: IMPORT_EVENT_SCHEMA_VERSION,
      ...body,
    });
    if (!parsed.success) {
      this.out.blockers.push(
        issue('EVENT_INVALID', 'An event for the import did not pass the event schema', line),
      );
      return false;
    }
    this.events.push(parsed.data);
    return true;
  }
}

/** Everything the events of the rows read. */
interface EventContext {
  readonly rates: PlanRates;
  readonly sink: EventSink;
  readonly out: Issues;
  readonly memberIdOf: (index: number) => string;
  readonly width: number;
}

/** The rate fields of a row's event. */
function rateFields(ctx: EventContext, row: SettleUpRow) {
  const rate = rateOf(ctx.rates, row) as string;
  const foreign = row.currency !== ctx.rates.base;
  return { rate, foreign };
}

function settlementEvent(ctx: EventContext, b: Built, t: NonNullable<Built['transfer']>): void {
  const row = b.row;
  const base = ctx.rates.base;
  const { rate, foreign } = rateFields(ctx, row);
  const baseAmount = foreign ? convertMinor(t.amount, rate, row.currency, base) : t.amount;
  if (baseAmount < 1) {
    ctx.out.blockers.push(
      issue(
        'RATE_TOO_SMALL',
        'A payment is worth less than one minor unit at the given rate',
        row.line,
      ),
    );
    return;
  }
  const payload = {
    from_member_id: ctx.memberIdOf(t.from),
    to_member_id: ctx.memberIdOf(t.to),
    amount: t.amount,
    currency: row.currency,
    ...(foreign ? { rate, rate_source: 'manual' as const } : { rate: SAME_CURRENCY_RATE }),
    base_amount: baseAmount,
    settled_date: row.date,
    method: 'manual' as const,
    note: null,
  };
  if (validateSettlementRate(payload, base).length > 0) {
    ctx.out.blockers.push(
      issue('EVENT_INVALID', 'A payment did not pass the core checks', row.line),
    );
    return;
  }
  const body = { type: 'settlement.created', entity_type: 'settlement', payload };
  if (ctx.sink.push(b.entityId, body, row.line)) {
    ctx.sink.addBase(payload.from_member_id, baseAmount);
    ctx.sink.addBase(payload.to_member_id, -baseAmount);
  }
}

/** The payer and owed lines of an expense item, by member id. */
function expenseLines(ctx: EventContext, e: NonNullable<Built['expense']>) {
  const payers: MemberLine[] = [];
  const owed: MemberLine[] = [];
  for (let i = 0; i < ctx.width; i++) {
    const p = e.paid[i] as number;
    const o = e.owed[i] as number;
    if (p !== 0) payers.push({ member_id: ctx.memberIdOf(i), amount: p });
    if (o !== 0) owed.push({ member_id: ctx.memberIdOf(i), amount: o });
  }
  payers.sort((a, c) => compareMemberIds(a.member_id, c.member_id));
  return { payers, owed };
}

/** The expense event of an item. `onSplit` gets the split kind for the preview row first. */
function expenseEvent(
  ctx: EventContext,
  b: Built,
  e: NonNullable<Built['expense']>,
  onSplit: (kind: 'equal' | 'exact') => void,
): void {
  const row = b.row;
  const base = ctx.rates.base;
  const { rate, foreign } = rateFields(ctx, row);
  const { payers, owed } = expenseLines(ctx, e);
  const { split, shares } = chooseSplit(e.amount, owed);
  onSplit(split.method === 'equal' ? 'equal' : 'exact');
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
    category_id: settleUpCategoryEntityId(row.category) as ExpenseCreatedPayload['category_id'],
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
    ctx.out.blockers.push(
      issue('EVENT_INVALID', 'An expense did not pass the core checks', row.line),
    );
    return;
  }
  const body = { type: 'expense.created', entity_type: 'expense', payload };
  if (ctx.sink.push(b.entityId, body, row.line)) {
    for (const l of converted.payers) ctx.sink.addBase(l.member_id, l.base_amount);
    for (const l of converted.shares) ctx.sink.addBase(l.member_id, -l.base_amount);
  }
}

/** The `member.added` events of the members the import creates. */
function memberEvents(sink: EventSink, members: readonly PlannedMember[], joinDate: string): void {
  for (const m of members) {
    if (m.action !== 'create' || m.memberId === null || m.name === null) continue;
    sink.push(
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
  out: Issues,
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
  const out: Issues = { blockers: [], warnings: [] };
  const { blockers, warnings } = out;
  const batchId = options.nextId();
  const useFileRates = options.useFileRates ?? true;
  fileIssues(file, options, out);

  // Members.
  const plannedMembers = planMembers(file.members, options.mapping, options.existingMembers, () =>
    options.nextId(),
  );
  const members = plannedMembers.members;
  blockers.push(...plannedMembers.blockers);
  warnings.push(...plannedMembers.warnings);

  const rates = planRates(file, options, useFileRates, out);
  const ctx: RowContext = { file, options, rates, out };
  const planned = planRows(ctx, members);
  const { built, skipped } = planned;
  const codes = [...planned.rowCounts.keys()].sort();
  const currencies = currencyChecks(ctx, members, planned, codes);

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
  const sink = new EventSink(options, batchId, out);
  memberEvents(sink, members, dateRange?.from ?? options.clientTs.slice(0, 10));
  const ectx: EventContext = {
    rates,
    sink,
    out,
    memberIdOf: (index) => members[index]?.memberId as string,
    width: file.members.length,
  };
  built.forEach((b, k) => {
    try {
      if (b.transfer !== undefined) settlementEvent(ectx, b, b.transfer);
      else if (b.expense !== undefined) {
        expenseEvent(ectx, b, b.expense, (split) => {
          rows[k] = { ...(rows[k] as PlannedRow), split };
        });
      }
    } catch {
      // Core helpers throw on values past the money limits (a huge amount times a large rate).
      blockers.push(
        issue('EVENT_INVALID', 'A row could not be converted into a valid event', b.row.line),
      );
    }
  });
  if (blockers.length > 0) return notReady();

  const { events } = sink;
  eventBalanceCheck(file, members, planned, codes, events, out);
  if (blockers.length > 0) return notReady();

  sink.push(
    batchId,
    {
      type: 'import.committed',
      entity_type: 'batch',
      payload: { source: 'settleup', file_sha256: options.fileSha256, event_count: events.length },
    },
    null,
  );
  if (blockers.length > 0) return notReady();

  const baseBalances = [...sink.baseTotals.entries()]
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
