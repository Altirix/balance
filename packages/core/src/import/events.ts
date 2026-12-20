import { at } from '../lookup';
import {
  CategoryId,
  ClientEvent,
  MemberId,
  RecurringBillId,
  type ExpenseCreatedPayload,
  type Split,
} from '@balance/schema';
import { SAME_CURRENCY_RATE, convertExpenseLines, convertMinor } from '../fx';
import { compareMemberIds } from '../money/allocate';
import { validateExpenseInvariants, validateSettlementRate } from '../projection/invariants';
import { computeShares } from '../split/compute';
import { billPayload, planRepeats, type PlannedRepeat, type RunLink } from './bills';
import { issue, type BlockerCode, type ImportIssue, type WarningCode } from './issues';
import {
  type CurrencyCheck,
  type ImportCounts,
  type ImportPlan,
  type PlannedMember,
  type PlannedRow,
  type SkippedRow,
  type SplitwiseImportOptions,
} from './plan';

/*
 * The second half of an import plan (F13), shared by every source: the preview rows and counts,
 * and the events of the batch. Each planner reads its file into `BuiltRow` items first.
 */

/** Event schema version that the importer writes (same as the web client). */
const IMPORT_EVENT_SCHEMA_VERSION = 1;

/** The blockers and warnings of a plan, in the order they are found. */
export interface PlanIssues {
  readonly blockers: ImportIssue<BlockerCode>[];
  readonly warnings: ImportIssue<WarningCode>[];
}

/** What a built row needs of its source row. */
export interface SourceRow {
  readonly line: number;
  readonly date: string;
  readonly currency: string;
}

/** A row of the file as an expense or a payment, before its event is built. */
export interface BuiltRow<R extends SourceRow> {
  readonly row: R;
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

/** Collects the events of a plan, each checked against the event schema. */
class EventSink {
  readonly events: ClientEvent[] = [];
  /** Base currency balance change by member ID. */
  readonly baseTotals = new Map<string, bigint>();

  constructor(
    private readonly options: SplitwiseImportOptions,
    private readonly batchId: string,
    private readonly out: PlanIssues,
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
      const text = 'An event for the import did not pass the event schema';
      this.out.blockers.push(issue('EVENT_INVALID', text, line));
      return false;
    }
    this.events.push(parsed.data);
    return true;
  }
}

/** One payer or share line of a planned expense. */
interface MemberLine {
  readonly member_id: MemberId;
  readonly amount: number;
}

/** Equal split when its shares equal the owed lines exactly, else an exact split. */
function chooseSplit(
  amount: number,
  owed: readonly MemberLine[],
): { split: Split; shares: MemberLine[] } {
  const sorted = owed
    .map((l) => ({ member_id: l.member_id, amount: l.amount }))
    .sort((a, b) => compareMemberIds(a.member_id, b.member_id));
  const ids = sorted.map((l) => l.member_id);
  const equal: Split = {
    method: 'equal',
    inputs: { participants: ids.map((member_id) => ({ member_id })) },
  };
  const shares = computeShares(amount, equal, { memberIds: ids });
  if (shares.every((s, i) => s.member_id === ids[i] && s.amount === sorted[i]?.amount)) {
    return { split: equal, shares: sorted };
  }
  return { split: { method: 'exact', inputs: { participants: sorted } }, shares: sorted };
}

/** Everything the events of the rows read. */
interface EventContext<R extends SourceRow> {
  readonly base: string;
  readonly sink: EventSink;
  readonly out: PlanIssues;
  readonly members: readonly PlannedMember[];
  readonly built: readonly BuiltRow<R>[];
  /** Base units for 1 unit of the row currency. */
  readonly rateOf: (row: R) => string;
  readonly categoryOf: (row: R) => string;
  /** The run of each kept repeat row, and the payloads of the runs, by built row index. */
  readonly runs: ReadonlyMap<number, RunLink>;
  readonly runPayloads: Map<number, ExpenseCreatedPayload>;
}

/** The member ID of a column; mapped and created columns always have one. */
const memberIdOf = (members: readonly PlannedMember[], index: number): MemberId =>
  MemberId.parse(at(members, index).memberId);

function settlementEvent<R extends SourceRow>(
  ctx: EventContext<R>,
  b: BuiltRow<R>,
  t: NonNullable<BuiltRow<R>['transfer']>,
): void {
  const { row } = b;
  const { base } = ctx;
  const rate = ctx.rateOf(row);
  const foreign = row.currency !== base;
  const baseAmount = foreign ? convertMinor(t.amount, rate, row.currency, base) : t.amount;
  if (baseAmount < 1) {
    const text = 'A payment is worth less than one minor unit at the given rate';
    ctx.out.blockers.push(issue('RATE_TOO_SMALL', text, row.line));
    return;
  }
  const payload = {
    from_member_id: memberIdOf(ctx.members, t.from),
    to_member_id: memberIdOf(ctx.members, t.to),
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

/** The payer and owed lines of an expense item; payers in member ID order. */
function expenseLines(
  members: readonly PlannedMember[],
  e: NonNullable<BuiltRow<SourceRow>['expense']>,
): { payers: MemberLine[]; owed: MemberLine[] } {
  const payers: MemberLine[] = [];
  const owed: MemberLine[] = [];
  e.paid.forEach((p, i) => {
    const o = at(e.owed, i);
    if (p !== 0) payers.push({ member_id: memberIdOf(members, i), amount: p });
    if (o !== 0) owed.push({ member_id: memberIdOf(members, i), amount: o });
  });
  payers.sort((a, c) => compareMemberIds(a.member_id, c.member_id));
  return { payers, owed };
}

/** The expense event of an item. `onSplit` gets the split kind for the preview row first. */
function expenseEvent<R extends SourceRow>(
  ctx: EventContext<R>,
  k: number,
  e: NonNullable<BuiltRow<R>['expense']>,
  onSplit: (kind: 'equal' | 'exact') => void,
): void {
  const b = at(ctx.built, k);
  const run = ctx.runs.get(k);
  const { row } = b;
  const { base } = ctx;
  const rate = ctx.rateOf(row);
  const { payers, owed } = expenseLines(ctx.members, e);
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
    category_id: CategoryId.parse(ctx.categoryOf(row)),
    amount: e.amount,
    currency: row.currency,
    rate,
    rate_source: row.currency !== base ? 'manual' : 'provider',
    base_amount: converted.base_amount,
    payers: converted.payers,
    split,
    shares: converted.shares,
    items: [],
    preset_id: null,
    recurring_bill_id: run === undefined ? null : RecurringBillId.parse(run.billId),
    occurrence_date: run?.occurrence ?? null,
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
    if (run !== undefined) ctx.runPayloads.set(k, payload);
    for (const l of converted.payers) ctx.sink.addBase(l.member_id, l.base_amount);
    for (const l of converted.shares) ctx.sink.addBase(l.member_id, -l.base_amount);
  }
}

/** The first row date that names each member index, so no imported row shows them inactive. */
function firstUseByIndex<R extends SourceRow>(built: readonly BuiltRow<R>[]): Map<number, string> {
  const first = new Map<number, string>();
  const note = (index: number, date: string) => {
    const known = first.get(index);
    if (known === undefined || date < known) first.set(index, date);
  };
  for (const b of built) {
    if (b.transfer !== undefined) {
      note(b.transfer.from, b.row.date);
      note(b.transfer.to, b.row.date);
    } else if (b.expense !== undefined) {
      const { paid, owed } = b.expense;
      paid.forEach((p, i) => {
        if (p !== 0 || owed[i] !== 0) note(i, b.row.date);
      });
    }
  }
  return first;
}

/** `member.added` of each new member, joining on their first row, else on `fileStart`. */
function memberEvents<R extends SourceRow>(
  sink: EventSink,
  members: readonly PlannedMember[],
  built: readonly BuiltRow<R>[],
  fileStart: string,
): void {
  const firstUse = firstUseByIndex(built);
  members.forEach((m, i) => {
    if (m.action !== 'create' || m.memberId === null || m.name === null) return;
    sink.push(
      m.memberId,
      {
        type: 'member.added',
        entity_type: 'member',
        payload: {
          name: m.name,
          periods: [{ join_date: firstUse.get(i) ?? fileStart, leave_date: null }],
          payment_handles: [],
        },
      },
      null,
    );
  });
}

/** The event of each built row, in file order; sets the split of the expense preview rows. */
function rowEvents<R extends SourceRow>(
  ctx: EventContext<R>,
  built: readonly BuiltRow<R>[],
  rows: PlannedRow[],
): void {
  built.forEach((b, k) => {
    try {
      if (b.transfer !== undefined) settlementEvent(ctx, b, b.transfer);
      else if (b.expense !== undefined) {
        expenseEvent(ctx, k, b.expense, (split) => {
          rows[k] = { ...at(rows, k), split };
        });
      }
    } catch {
      // Core helpers throw on values past the money limits (a huge amount times a large rate).
      ctx.out.blockers.push(
        issue('EVENT_INVALID', 'A row could not be converted into a valid event', b.row.line),
      );
    }
  });
}

/** `recurring.created` of each kept series, after the members and before its runs. */
function billEvents<R extends SourceRow>(
  ctx: EventContext<R>,
  kept: readonly { readonly series: PlannedRepeat; readonly billId: string }[],
): void {
  const firstOther = ctx.sink.events.findIndex((e) => e.type !== 'member.added');
  const rest = ctx.sink.events.splice(firstOther === -1 ? ctx.sink.events.length : firstOther);
  for (const { series, billId } of kept) {
    const payload = billPayload(
      series,
      series.runs.flatMap((r) => {
        const p = ctx.runPayloads.get(r.index);
        return p === undefined ? [] : [{ occurrence: r.occurrence, payload: p }];
      }),
    );
    if (payload === null) continue;
    const body = { type: 'recurring.created', entity_type: 'recurring', payload };
    ctx.sink.push(billId, body, null);
  }
  ctx.sink.events.push(...rest);
}

function repeatsOf<R extends SourceRow>(parts: PlanParts<R>, fileEnd: string): PlannedRepeat[] {
  const rows = parts.built.flatMap((b, index) =>
    b.expense === undefined || b.transfer !== undefined
      ? []
      : [
          {
            index,
            date: b.row.date,
            title: b.expense.title,
            amount: b.expense.amount,
            currency: b.row.currency,
          },
        ],
  );
  return planRepeats(rows, parts.options.repeats, fileEnd);
}

/** What a planner hands over once it has read its file into built rows. */
export interface PlanParts<R extends SourceRow> {
  readonly source: 'splitwise' | 'settleup';
  readonly options: SplitwiseImportOptions;
  readonly batchId: string;
  readonly out: PlanIssues;
  readonly file: { readonly rows: readonly R[]; readonly rowErrors: readonly unknown[] };
  readonly members: PlannedMember[];
  readonly built: readonly BuiltRow<R>[];
  readonly skipped: SkippedRow[];
  readonly currencies: CurrencyCheck[];
  readonly rateOf: (row: R) => string;
  readonly categoryOf: (row: R) => string;
  /** A last check on the built events, before the commit event. */
  readonly checkEvents?: (events: readonly ClientEvent[]) => void;
}

function previewRows<R extends SourceRow>(built: readonly BuiltRow<R>[]): PlannedRow[] {
  return built.map((b) => ({
    line: b.row.line,
    kind: b.transfer !== undefined ? 'settlement' : 'expense',
    entityId: b.entityId,
    date: b.row.date,
    currency: b.row.currency,
    amount: b.transfer?.amount ?? b.expense?.amount ?? 0,
    split: null,
  }));
}

function countsOf<R extends SourceRow>(
  parts: PlanParts<R>,
  events: number,
  repeats: readonly PlannedRepeat[],
): ImportCounts {
  const { built, members } = parts;
  const kept = repeats.filter((r) => r.keep);
  return {
    recurringBills: kept.length,
    runs: kept.reduce((n, r) => n + r.runs.length, 0),
    rows: parts.file.rows.length,
    expenses: built.filter((b) => b.expense !== undefined).length,
    settlements: built.filter((b) => b.transfer !== undefined).length,
    skipped: parts.skipped.length,
    rowErrors: parts.file.rowErrors.length,
    membersCreated: members.filter((m) => m.action === 'create').length,
    membersMapped: members.filter((m) => m.action === 'map').length,
    membersSkipped: members.filter((m) => m.action === 'skip').length,
    events,
  };
}

/** The events of the batch, or null when a blocker stops them. */
function eventsOf<R extends SourceRow>(
  parts: PlanParts<R>,
  rows: PlannedRow[],
  fileStart: string,
  repeats: readonly PlannedRepeat[],
): EventSink | null {
  const { options, out, members } = parts;
  const sink = new EventSink(options, parts.batchId, out);
  memberEvents(sink, members, parts.built, fileStart);
  const kept = repeats.filter((r) => r.keep).map((r) => ({ series: r, billId: options.nextId() }));
  const runs = new Map<number, RunLink>();
  for (const { series, billId } of kept) {
    for (const run of series.runs) runs.set(run.index, { billId, occurrence: run.occurrence });
  }
  const ctx: EventContext<R> = {
    base: options.baseCurrency,
    sink,
    out,
    members,
    built: parts.built,
    rateOf: parts.rateOf,
    categoryOf: parts.categoryOf,
    runs,
    runPayloads: new Map(),
  };
  rowEvents(ctx, parts.built, rows);
  if (out.blockers.length > 0) return null;
  billEvents(ctx, kept);
  if (out.blockers.length > 0) return null;
  parts.checkEvents?.(sink.events);
  if (out.blockers.length > 0) return null;
  const payload = {
    source: parts.source,
    file_sha256: options.fileSha256,
    event_count: sink.events.length,
  };
  sink.push(parts.batchId, { type: 'import.committed', entity_type: 'batch', payload }, null);
  return out.blockers.length > 0 ? null : sink;
}

/** The plan from its parts; with no blocker, with the events of the batch (`ImportPlan.events`). */
export function finishPlan<R extends SourceRow>(parts: PlanParts<R>): ImportPlan {
  const { out, members, built } = parts;
  if (built.length === 0 && !members.some((m) => m.action === 'create')) {
    out.blockers.push(issue('NOTHING_TO_IMPORT', 'The file has no rows or members to import'));
  }
  const dates = parts.file.rows.map((r) => r.date).sort();
  const dateRange =
    dates.length === 0 ? null : { from: at(dates, 0), to: at(dates, dates.length - 1) };
  const rows = previewRows(built);
  const repeats = repeatsOf(parts, dateRange?.to ?? '');
  const planOf = (
    ready: boolean,
    baseBalances: ImportPlan['baseBalances'],
    events: readonly ClientEvent[],
  ): ImportPlan => ({
    ready,
    batchId: parts.batchId,
    blockers: out.blockers,
    warnings: out.warnings,
    members,
    rows,
    skipped: parts.skipped,
    currencies: parts.currencies,
    baseBalances,
    counts: countsOf(parts, ready ? events.length : 0, repeats),
    repeats,
    dateRange,
    events,
  });
  const notReady = (): ImportPlan => planOf(false, null, []);
  if (out.blockers.length > 0) return notReady();
  const sink = eventsOf(
    parts,
    rows,
    dateRange?.from ?? parts.options.clientTs.slice(0, 10),
    repeats,
  );
  if (sink === null) return notReady();
  const baseBalances = [...sink.baseTotals.entries()]
    .map(([memberId, v]) => ({ memberId, amount: Number(v) }))
    .sort((a, b) => compareMemberIds(a.memberId, b.memberId));
  return planOf(true, baseBalances, sink.events);
}
