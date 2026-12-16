import { and, asc, eq, inArray, lte, sql, type SQL } from 'drizzle-orm';
import {
  dueOccurrences,
  RecurrenceError,
  type CatchUpResult,
  type RateTable,
  type ProjectionState,
  type RecurrenceErrorCode,
} from '@balance/core';
import type { ClientEvent, PushErrorCode } from '@balance/schema';
import {
  appendInTransaction,
  SERVER_CALLER,
  claimKey,
  events,
  EventsRejectedError,
  groups,
  InstanceFullError,
  lastPostedDate,
  OCCURRENCE_EXISTS_REASON,
  QuotaExceededError,
  recurringBills,
  safeErrorLabel,
  takenOccurrences,
  type AppendOutcome,
  type AppendResult,
  type Database,
  type GroupQuota,
  type GroupStateLoader,
  type InstanceGuard,
  type Transaction,
} from '@balance/api/store';
import {
  BILL_LOCK_CLASS,
  DUE_LOOKAHEAD_DAYS,
  MAX_APPEND_ATTEMPTS,
  MAX_PUSH_EVENTS,
  MAX_RECURRING_CATCH_UP,
} from './constants';
import type { Log } from './log';
import { occurrenceEvent } from './occurrence';
import { lockRunRate, readRateTable, type RateWaitCode } from './rates/table';

/** Why a bill posted nothing (or less than was due) in a tick. Codes only, no data. */
export type BillFailureCode =
  RecurrenceErrorCode | PushErrorCode | 'QUOTA_EXCEEDED' | 'INSTANCE_FULL' | 'INTERNAL';

/** A bill that could not post a due run. The run and later ones wait for the next tick. */
export interface BillFailure {
  groupId: string;
  billId: string;
  code: BillFailureCode;
}

/** What one tick did. Counts and failures, for the log, the health signal, and tests. */
export interface TickReport {
  /** Due bills the tick looked at. */
  bills: number;
  /** Runs posted as new events. */
  posted: number;
  /** Due runs found already posted (event stored, or the bill and date have an expense). */
  skipped: number;
  /** Bills another worker held, left to it. */
  busy: number;
  /**
   * Bills in a foreign currency that hold back a run until the provider has a final rate for
   * its date. They keep their `next_due` and are tried again next tick. Not a failure.
   */
  waiting: number;
  failures: BillFailure[];
  /** True when a stop request ended the tick early. */
  stopped: boolean;
}

/** Dependencies of a tick. */
export interface TickDeps {
  db: Database;
  /** Projected group state, the same loader type as the API push path. */
  loader: GroupStateLoader;
  /** Group quota (D25). Posts that would pass it are refused like a client push. */
  quota?: GroupQuota;
  /** Instance caps (F5). */
  instance?: InstanceGuard;
  /** Due bills read by one query. */
  batchSize: number;
  log: Log;
  /** Checked between bills: true ends the tick early (graceful shutdown). */
  shouldStop?: () => boolean;
  /**
   * Test hook: runs inside the post transaction after the append and before `next_due` is
   * stored. A throw rolls the whole post back, like a crash at that point.
   */
  afterAppend?: (bill: DueBill) => void | Promise<void>;
}

/** One row of the due query. */
export interface DueBill {
  groupId: string;
  billId: string;
  nextDue: string;
}

/** One run ready to post. */
interface Run {
  date: string;
  event: ClientEvent;
}

interface RunFailure {
  code: BillFailureCode;
  date: string;
}

/** The first run that waits for a final rate. */
interface RunWait {
  code: RateWaitCode;
  date: string;
}

type ChunkOutcome =
  | { kind: 'busy' }
  | { kind: 'idle' }
  | {
      kind: 'done';
      posted: number;
      skipped: number;
      /** More runs are due than this chunk took. */
      more: boolean;
      failure: RunFailure | null;
      /** A run waits for a rate: it and the later runs are not posted. */
      wait: RunWait | null;
      appended: AppendOutcome | null;
    };

const MS_PER_DAY = 86_400_000;

/**
 * Upper bound of `next_due` for the due query: the UTC date of `now` plus one day. The local
 * date of any time zone is at most that, so the query never misses a bill; the exact local date
 * is checked for each bill by core `dueOccurrences`.
 */
export function dueQueryBound(now: Date): string {
  return new Date(now.getTime() + DUE_LOOKAHEAD_DAYS * MS_PER_DAY).toISOString().slice(0, 10);
}

/**
 * One page of due bills in `(next_due, group_id, id)` order after `after`. Uses the partial
 * index `recurring_bills_due_idx`: paused, deleted, and ended bills are not in it. Keyset
 * paging, so a bill that fails and keeps its `next_due` cannot hold up the rest of the tick.
 */
export async function dueBills(
  db: Database,
  bound: string,
  after: DueBill | null,
  limit: number,
): Promise<DueBill[]> {
  const b = recurringBills;
  const conditions: SQL[] = [
    sql`not ${b.paused}`,
    sql`not ${b.deleted}`,
    sql`${b.nextDue} is not null`,
    lte(b.nextDue, bound),
  ];
  if (after !== null) {
    conditions.push(
      sql`(${b.nextDue}, ${b.groupId}, ${b.id}) > (${after.nextDue}::date, ${after.groupId}::uuid, ${after.billId}::uuid)`,
    );
  }
  const rows = await db
    .select({ groupId: b.groupId, billId: b.id, nextDue: b.nextDue })
    .from(b)
    .where(and(...conditions))
    .orderBy(asc(b.nextDue), asc(b.groupId), asc(b.id))
    .limit(limit);
  return rows.flatMap((r) => (r.nextDue === null ? [] : [{ ...r, nextDue: r.nextDue }]));
}

/** Takes the worker lock of one bill for the transaction, or returns false when another holds it. */
async function tryLockBill(tx: Transaction, bill: DueBill): Promise<boolean> {
  const key = `${bill.groupId}:${bill.billId}`;
  const result = (await tx.execute(
    sql`select pg_try_advisory_xact_lock(${BILL_LOCK_CLASS}::int, hashtext(${key})) as locked`,
  )) as unknown as { rows: { locked: boolean }[] };
  return result.rows[0]?.locked === true;
}

async function storedEventIds(tx: Transaction, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await tx.select({ id: events.id }).from(events).where(inArray(events.id, ids));
  return new Set(rows.map((r) => r.id));
}

/**
 * A result that means the run is already posted: the same event (`duplicate`), the same ID with
 * another payload after a bill edit (`id_reuse`, I03), or another expense for the bill and date
 * (I13).
 */
function alreadyPosted(r: AppendResult): boolean {
  return (
    r.status === 'duplicate' ||
    r.status === 'id_reuse' ||
    (r.status === 'invalid' && r.reason === OCCURRENCE_EXISTS_REASON)
  );
}

interface AppendRuns {
  appended: AppendOutcome | null;
  posted: number;
  skipped: number;
  failure: RunFailure | null;
}

/** The failure of a push that a group or instance cap refused, or null for another error. */
function capFailure(err: unknown, first: Run): RunFailure | null {
  if (err instanceof QuotaExceededError) return { code: 'QUOTA_EXCEEDED', ...at(first) };
  if (err instanceof InstanceFullError) return { code: 'INSTANCE_FULL', ...at(first) };
  return null;
}

/**
 * Sorts the runs of a rejected push: runs already posted are dropped, and at the first run with
 * another refusal the bill stops. `next` holds the runs to try again.
 */
function sortRejected(
  pending: readonly Run[],
  err: EventsRejectedError,
): { next: Run[]; skipped: number; failure: RunFailure | null } {
  const byId = new Map(err.results.map((r) => [r.id, r]));
  const next: Run[] = [];
  let skipped = 0;
  for (const run of pending) {
    const r = byId.get(run.event.id);
    if (r !== undefined && alreadyPosted(r)) {
      skipped += 1;
      continue;
    }
    if (r !== undefined && r.status === 'invalid') {
      return { next, skipped, failure: { code: r.code ?? 'INVARIANT_VIOLATION', date: run.date } };
    }
    next.push(run);
  }
  return { next, skipped, failure: null };
}

/**
 * Appends runs through the API append path in a savepoint, with system authorship allowed.
 * A rejection names each refused event: runs already posted are dropped, and at the first run
 * with another refusal the bill stops (later runs wait, so runs post in date order). Then the
 * rest is tried again.
 */
async function appendRuns(
  tx: Transaction,
  deps: TickDeps,
  groupId: string,
  runs: readonly Run[],
): Promise<AppendRuns> {
  let pending = [...runs];
  let skipped = 0;
  let failure: RunFailure | null = null;
  for (let attempt = 0; attempt < MAX_APPEND_ATTEMPTS && pending.length > 0; attempt += 1) {
    try {
      const appended = await tx.transaction((sp) =>
        appendInTransaction(
          sp,
          groupId,
          pending.map((r) => r.event),
          {
            loader: deps.loader,
            // The worker is the server itself: no client credential to check (PIN review, R2).
            caller: SERVER_CALLER,
            allowSystemAuthor: true,
            quota: deps.quota,
            instance: deps.instance,
          },
        ),
      );
      const posted = appended.results.filter((r) => r.status === 'inserted').length;
      skipped += appended.results.length - posted;
      return { appended, posted, skipped, failure };
    } catch (err) {
      const first = pending[0] as Run;
      const cap = capFailure(err, first);
      if (cap !== null) return { appended: null, posted: 0, skipped, failure: cap };
      if (!(err instanceof EventsRejectedError)) throw err;
      const sorted = sortRejected(pending, err);
      skipped += sorted.skipped;
      failure = sorted.failure ?? failure;
      if (sorted.next.length === pending.length) {
        // Nothing named a run: stop the bill here rather than loop.
        return { appended: null, posted: 0, skipped, failure: { code: 'INTERNAL', ...at(first) } };
      }
      pending = sorted.next;
    }
  }
  return { appended: null, posted: 0, skipped, failure };
}

function at(run: Run): { date: string } {
  return { date: run.date };
}

/** A chunk that posted nothing and has nothing more. */
const EMPTY_DONE = {
  kind: 'done',
  posted: 0,
  skipped: 0,
  more: false,
  failure: null,
  wait: null,
  appended: null,
} as const;

type BillRecord = NonNullable<ProjectionState['recurring'][string]>;

/** The due runs of a bill, or the failure of a rule that cannot be read. */
function listDue(
  record: BillRecord,
  nextDue: string,
  lastPosted: string | null,
  now: Date,
  timeZone: string,
  limit: number,
): CatchUpResult | { failure: RunFailure } {
  try {
    return dueOccurrences({
      rule: record.data,
      status: { paused: record.paused, resumeFrom: record.resumeFrom },
      lastPosted,
      nextDue,
      now,
      timeZone,
      limit,
    });
  } catch (err) {
    if (!(err instanceof RecurrenceError)) throw err;
    return { failure: { code: err.code, date: nextDue } };
  }
}

/** The stored rates for the run dates of a bill in a foreign currency, else null. */
async function rateTableFor(
  tx: Transaction,
  currency: string,
  baseCurrency: string,
  dates: readonly string[],
): Promise<RateTable | null> {
  const first = dates[0];
  const last = dates.at(-1);
  if (currency === baseCurrency || first === undefined || last === undefined) return null;
  return readRateTable(tx, [currency, baseCurrency], first, last);
}

/**
 * Builds the event of each due run, in date order. It stops at the first run that waits for a
 * final rate, or whose expense cannot be built: later runs wait too, so runs post in date order.
 */
function buildRuns(
  state: ProjectionState,
  groupId: string,
  record: BillRecord,
  dates: readonly string[],
  table: RateTable | null,
  baseCurrency: string,
): { runs: Run[]; failure: RunFailure | null; wait: RunWait | null } {
  const runs: Run[] = [];
  for (const date of dates) {
    try {
      const locked =
        table === null ? null : lockRunRate(table, date, record.data.currency, baseCurrency);
      if (locked?.kind === 'wait')
        return { runs, failure: null, wait: { code: locked.code, date } };
      const rate = locked === null ? null : locked.rate;
      runs.push({ date, event: occurrenceEvent(state, groupId, record, date, rate) });
    } catch (err) {
      if (!(err instanceof RecurrenceError)) throw err;
      return { runs, failure: { code: err.code, date }, wait: null };
    }
  }
  return { runs, failure: null, wait: null };
}

/**
 * The runs not posted yet. Already posted: the event ID is stored (same run, maybe with an older
 * payload), or the bill and date already have an expense (I13).
 */
async function unpostedRuns(tx: Transaction, bill: DueBill, runs: readonly Run[]): Promise<Run[]> {
  const stored = await storedEventIds(
    tx,
    runs.map((r) => r.event.id),
  );
  const taken = await takenOccurrences(
    tx,
    bill.groupId,
    runs.map((r) => ({
      billId: bill.billId,
      occurrenceDate: r.date,
      expenseId: r.event.entity_id,
      eventId: r.event.id,
    })),
  );
  return runs.filter((r) => !stored.has(r.event.id) && !taken.has(claimKey(bill.billId, r.date)));
}

/**
 * Posts up to `limit` due runs of one bill in one transaction (04 Algorithms section 8.2):
 * 1. Try the bill lock; another worker on the same bill means skip it.
 * 2. Lock the group row (the push path's lock, taken first like a push, so no deadlock), then
 *    read the bill row again: under the lock it is current, so a second worker sees the moved
 *    `next_due` and posts nothing.
 * 3. Fold the group state; list the due runs from the last posted run, `next_due` and
 *    `resume_from` in the group time zone; build each expense with the roster of its date. A bill
 *    in a foreign currency also reads the stored rates and locks the rate of each run date; a run
 *    with no final rate yet is not built and keeps the bill at that date (see `lockRunRate`).
 * 4. Drop runs already posted, append the rest through the API append path, then store the new
 *    `next_due`, all in the same transaction.
 */
async function postChunk(
  deps: TickDeps,
  bill: DueBill,
  now: Date,
  limit: number,
): Promise<ChunkOutcome> {
  const { db } = deps;
  const where = and(eq(recurringBills.groupId, bill.groupId), eq(recurringBills.id, bill.billId));
  const outcome = await db.transaction(async (tx): Promise<ChunkOutcome> => {
    if (!(await tryLockBill(tx, bill))) return { kind: 'busy' };
    const [group] = await tx
      .select({ headSeq: groups.headSeq, deletedAt: groups.deletedAt })
      .from(groups)
      .where(eq(groups.id, bill.groupId))
      .for('update');
    // A deleted group (D27, O3) gets no more posts; its purge removes the bill row.
    if (group === undefined || group.deletedAt !== null) return { kind: 'idle' };
    const [row] = await tx.select().from(recurringBills).where(where);
    if (row === undefined || row.paused || row.deleted || row.nextDue === null) {
      return { kind: 'idle' };
    }
    const loaded = await deps.loader.load(tx, bill.groupId, group.headSeq);
    const record = loaded.state.recurring[bill.billId];
    const timeZone = loaded.state.group?.data.time_zone;
    if (record === undefined || record.paused || record.deleted || timeZone === undefined) {
      await tx.update(recurringBills).set({ nextDue: null }).where(where);
      return { kind: 'idle' };
    }
    const lastPosted = await lastPostedDate(tx, bill.groupId, bill.billId);
    const due = listDue(record, row.nextDue, lastPosted, now, timeZone, limit);
    if ('failure' in due) return { ...EMPTY_DONE, failure: due.failure };

    // A bill in another currency than the base currency posts a run only with the final
    // provider rate of its date (D11, D13). One read covers every run of the chunk.
    const baseCurrency = loaded.state.group?.data.base_currency as string;
    const table = await rateTableFor(tx, record.data.currency, baseCurrency, due.due);
    const built = buildRuns(loaded.state, bill.groupId, record, due.due, table, baseCurrency);
    const { runs } = built;
    let failure = built.failure;
    const wait = built.wait;
    const fresh = await unpostedRuns(tx, bill, runs);
    let skipped = runs.length - fresh.length;
    let posted = 0;
    let appended: AppendOutcome | null = null;
    if (fresh.length > 0) {
      const out = await appendRuns(tx, deps, bill.groupId, fresh);
      appended = out.appended;
      posted = out.posted;
      skipped += out.skipped;
      // A refusal inside the chunk comes before any build failure after it.
      if (out.failure !== null) failure = out.failure;
    }
    await deps.afterAppend?.(bill);
    // The first run that did not post stays due: a refusal, a build failure, or a rate wait.
    const stop = [failure?.date, wait?.date].filter((d) => d !== undefined).sort()[0];
    const nextDue = stop ?? due.nextDue;
    if (nextDue !== row.nextDue) await tx.update(recurringBills).set({ nextDue }).where(where);
    return {
      kind: 'done',
      posted,
      skipped,
      more: due.truncated && failure === null && wait === null,
      failure,
      wait,
      appended,
    };
  });
  if (outcome.kind === 'done' && outcome.appended !== null) {
    deps.loader.remember(bill.groupId, outcome.appended.loaded);
    deps.instance?.recordCommitted({ groups: 0, bytes: outcome.appended.newBytes });
  }
  return outcome;
}

/**
 * Posts the due runs of one bill, at most `MAX_RECURRING_CATCH_UP` in this tick (02
 * Architecture section 6.2), in chunks of at most one push. The rest post on the next tick.
 */
async function processBill(
  deps: TickDeps,
  bill: DueBill,
  now: Date,
  report: TickReport,
): Promise<void> {
  let budget = MAX_RECURRING_CATCH_UP;
  while (budget > 0) {
    const out = await postChunk(deps, bill, now, Math.min(budget, MAX_PUSH_EVENTS));
    if (out.kind === 'busy') {
      report.busy += 1;
      return;
    }
    if (out.kind === 'idle') return;
    report.posted += out.posted;
    report.skipped += out.skipped;
    if (out.wait !== null) {
      report.waiting += 1;
      deps.log('info', `recurring run waits for a rate: ${out.wait.code}`);
    }
    if (out.failure !== null) {
      report.failures.push({ groupId: bill.groupId, billId: bill.billId, code: out.failure.code });
      deps.log('warn', `recurring bill not posted: ${out.failure.code}`);
      return;
    }
    if (out.wait !== null) return;
    if (!out.more) return;
    budget -= out.posted + out.skipped;
  }
}

/**
 * One tick of the recurring worker (D18). Reads due bills page by page from the partial index,
 * and posts each one in its own transactions. A failing bill is logged with its code and does
 * not stop other bills or groups. `now` is the only clock: tests step it.
 */
export async function runTick(deps: TickDeps, now: Date): Promise<TickReport> {
  const report: TickReport = {
    bills: 0,
    posted: 0,
    skipped: 0,
    busy: 0,
    waiting: 0,
    failures: [],
    stopped: false,
  };
  const bound = dueQueryBound(now);
  let cursor: DueBill | null = null;
  for (;;) {
    const page = await dueBills(deps.db, bound, cursor, deps.batchSize);
    for (const bill of page) {
      if (deps.shouldStop?.() === true) {
        report.stopped = true;
        return report;
      }
      report.bills += 1;
      try {
        await processBill(deps, bill, now, report);
      } catch (err) {
        // Not a rule or data problem of the bill (for example a lost connection). Log the error
        // class only and go on: the bill keeps its `next_due` and comes back next tick.
        report.failures.push({ groupId: bill.groupId, billId: bill.billId, code: 'INTERNAL' });
        deps.log('error', `recurring bill failed: ${safeErrorLabel(err)}`);
      }
    }
    const last = page.at(-1);
    if (page.length < deps.batchSize || last === undefined) return report;
    cursor = last;
  }
}
