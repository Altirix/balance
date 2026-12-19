import {
  applyPending,
  countProvisionalRates,
  planRateConfirmations,
  type ProjectionState,
  type RateConfirmationBody,
  type Revision,
} from '@balance/core';
import {
  ClientEvent,
  MAX_RATE_LOOKBACK_DAYS,
  RATES_MAX_AGE_SECONDS,
  type StoredEvent,
} from '@balance/schema';
import type { GroupAuth } from '../api/client';
import { fetchRates as defaultFetchRates, type FetchRates } from '../api/rates';
import { isRecord } from '../db/record';
import { getDeviceId } from '../db/identity';
import type { BalanceDb } from '../db/schema';
import { saveEvent } from '../features/expenses/save';
import {
  addDays,
  loadRateTable,
  mergeRanges,
  pruneRates,
  rateCacheSignature,
  storeRates,
  utcDate,
  type DateRange,
} from '../fx/cache';
import { buildEnvelope } from '../group/envelope';
import { groupRange, loadConfirmedState, loadState } from '../group/local';
import { RATE_NOTICE_KEY_PREFIX, RATE_REFUSED_BACKOFF_MS } from './constants';
import { isRateConfirmation, loadRateRefused, rateRefusedKey } from './outbox';

/** Days of rates a routine refresh asks for, ending today: what an offline device can use (D13). */
const RATE_CACHE_DAYS = 31;
/** Wait between two routine refreshes of the rate cache. */
const RATE_REFRESH_MS = 6 * 60 * 60_000;
/**
 * Wait between refreshes while a provisional rate waits for its final rate. Equal to the server's
 * `Cache-Control: max-age` on rates, so no refresh reads a stale reply.
 */
export const RATE_PENDING_REFRESH_MS = RATES_MAX_AGE_SECONDS * 1000;
/** Most rates requests in one refresh: the routine window plus older provisional dates. */
const RATE_MAX_REQUESTS_PER_REFRESH = 3;
/** Key in `meta` of the time (ms since epoch) of the last rate refresh attempt. */
const RATE_REFRESHED_AT_KEY = 'fx_rates_refreshed_at';

/**
 * What the engine gives the hook after a pull, inside the group's sync lock. `auth` is for hooks
 * that call group routes; the rates route is public and gets no credentials.
 */
export interface AfterPullContext {
  db: BalanceDb;
  groupId: string;
  auth: GroupAuth;
}

/** Runs after every pull of a sync run. It must not throw. */
export type AfterPullHook = (ctx: AfterPullContext) => Promise<void>;

/** Seams of the rate hook. Every field has a production default. */
export interface RateHookDeps {
  fetchRates?: FetchRates;
  now?: () => number;
}

/** What one run of the rate hook did, for tests. */
export interface RateHookResult {
  /** Rates requests that succeeded. */
  fetched: number;
  /** Confirmation events queued in the outbox. */
  queued: number;
}

/** Dates of provisional expenses and settlements, the ones that wait for a final rate. */
function provisionalDates(state: ProjectionState): string[] {
  const records = [
    ...Object.values(state.expenses).map((r) => ({ ...r, date: r.data.expense_date })),
    ...Object.values(state.settlements).map((r) => ({ ...r, date: r.data.settled_date })),
  ];
  const waiting = records.filter((r) => !r.deleted && r.data.rate_source === 'provisional');
  return [...new Set(waiting.map((r) => r.date))];
}

/**
 * Requests for one refresh: the routine window ending today, then each provisional date with
 * its look-back days and the days after it up to today (a final rate needs a later published
 * day, `rateIsFinal`). At most `RATE_MAX_REQUESTS_PER_REFRESH`, newest first.
 */
export function refreshRanges(today: string, dates: readonly string[]): DateRange[] {
  const windowStart = addDays(today, -(RATE_CACHE_DAYS - 1));
  const ranges: DateRange[] = [{ from: windowStart, to: today }];
  for (const date of dates) {
    if (date > today) continue;
    const to = addDays(date, MAX_RATE_LOOKBACK_DAYS);
    ranges.push({ from: addDays(date, -MAX_RATE_LOOKBACK_DAYS), to: to < today ? to : today });
  }
  return mergeRanges(ranges)
    .sort((a, b) => (a.to < b.to ? 1 : a.to > b.to ? -1 : 0))
    .slice(0, RATE_MAX_REQUESTS_PER_REFRESH);
}

/**
 * Refreshes the rate cache when it is due: every `RATE_REFRESH_MS`, or every
 * `RATE_PENDING_REFRESH_MS` while a provisional rate waits. The attempt time is saved first, so a
 * failing server is not asked again at once. Returns the number of good requests.
 */
async function refreshCache(
  db: BalanceDb,
  state: ProjectionState,
  fetchRates: FetchRates,
  now: number,
): Promise<number> {
  const dates = provisionalDates(state);
  const last = (await db.meta.get(RATE_REFRESHED_AT_KEY))?.value;
  const since = typeof last === 'number' ? now - last : Number.POSITIVE_INFINITY;
  const due = since >= RATE_REFRESH_MS || (dates.length > 0 && since >= RATE_PENDING_REFRESH_MS);
  if (!due) return 0;
  await db.meta.put({ key: RATE_REFRESHED_AT_KEY, value: now });
  const today = utcDate(now);
  let fetched = 0;
  for (const range of refreshRanges(today, dates)) {
    try {
      await storeRates(db, await fetchRates(range));
      fetched += 1;
    } catch {
      // Offline, server error, or a bad reply: keep the cache as it is and try at the next due time.
      break;
    }
  }
  if (fetched > 0) await pruneRates(db, today);
  return fetched;
}

/** The client event for one planned confirmation, authored by this device's member. */
function confirmationEvent(
  plan: RateConfirmationBody,
  groupId: string,
  deviceId: string,
  memberId: string,
  now: number,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(
      { groupId, deviceId, authorMemberId: memberId, now: new Date(now) },
      plan.entity_id,
      plan.base_version,
    ),
    type: plan.type,
    entity_type: plan.entity_type,
    payload: plan.payload,
  });
}

/**
 * Queues the rate confirmations of the group (D13, 04 Algorithms section 4.5). Plans on the state
 * with the outbox on top, so a confirmation that waits in the outbox is not planned again. A
 * device without a selected member writes nothing: events need a member author (D02); another
 * device confirms. Returns the number of queued events.
 */
async function queueConfirmations(
  db: BalanceDb,
  groupId: string,
  state: ProjectionState,
  now: number,
): Promise<number> {
  if (countProvisionalRates(state) === 0) return 0;
  // After a refusal by `RATE_MISMATCH` or `RATE_UNAVAILABLE`, wait for new rates or the back-off.
  const refused = await loadRateRefused(db, groupId);
  if (refused !== null) {
    // A note from the future (the clock went back) does not block for ever.
    const waiting = now >= refused.at && now - refused.at < RATE_REFUSED_BACKOFF_MS;
    if (waiting && refused.signature === (await rateCacheSignature(db))) {
      return 0;
    }
    await db.meta.delete(rateRefusedKey(groupId));
  }
  const plan = planRateConfirmations(state, await loadRateTable(db));
  if (plan.length === 0) return 0;
  const memberId = (await db.groups.get(groupId))?.selected_member_id ?? null;
  if (memberId === null || state.members[memberId] === undefined) return 0;
  const deviceId = await getDeviceId(db);
  const events = plan.map((p) => confirmationEvent(p, groupId, deviceId, memberId, now));
  // Same check as a saved expense: queue only what applies on the current view.
  const view = applyPending(state, events);
  const ok = new Set(view.applied);
  let queued = 0;
  for (const event of events) {
    if (!ok.has(event.id)) continue;
    await saveEvent(event, db);
    queued += 1;
  }
  return queued;
}

/**
 * One run of the rate hook: refresh the cache when due, queue the confirmations of
 * provisional rates, and note confirmed rates that changed balances for the notice. Never
 * throws: rates are a background task and must not fail the sync run.
 */
export async function runRateHook(
  ctx: AfterPullContext,
  deps: RateHookDeps = {},
): Promise<RateHookResult> {
  const { db, groupId } = ctx;
  const now = (deps.now ?? Date.now)();
  const result: RateHookResult = { fetched: 0, queued: 0 };
  try {
    const state = await loadState(groupId, db);
    result.fetched = await refreshCache(db, state, deps.fetchRates ?? defaultFetchRates, now);
    result.queued = await queueConfirmations(db, groupId, state, now);
    await noteRateChanges(db, groupId, await loadConfirmedState(groupId, db));
  } catch {
    // A storage or schema problem: skip this run. The next sync run tries again.
  }
  return result;
}

/** The rate notice of one group, kept in `meta` under `RATE_NOTICE_KEY_PREFIX`. */
interface RateNoticeRow {
  /** Highest seq already checked for rate confirmations. */
  cursor: number;
  /** Entries whose base amount a confirmed rate changed since the last OK. */
  changed: number;
}

async function readRateNotice(db: BalanceDb, groupId: string) {
  const key = `${RATE_NOTICE_KEY_PREFIX}${groupId}`;
  const value = (await db.meta.get(key))?.value;
  const row: RateNoticeRow | null =
    isRecord(value) && typeof value.cursor === 'number' && typeof value.changed === 'number'
      ? { cursor: value.cursor, changed: value.changed }
      : null;
  return { key, row };
}

function baseAmountOf(revision: Revision | undefined): unknown {
  const data: unknown = revision?.record.data;
  return isRecord(data) ? data.base_amount : undefined;
}

/** True when the confirmation `event` changed the base amount of its entity (balances moved). */
function changedBalances(state: ProjectionState, event: StoredEvent): boolean {
  const revisions = state.history[event.entity_id] ?? [];
  const i = revisions.findIndex((r) => r.record.lastEventId === event.id);
  return i > 0 && baseAmountOf(revisions[i]) !== baseAmountOf(revisions[i - 1]);
}

/**
 * Counts stored rate confirmations after the notice cursor that changed balances (D13: "after
 * sync the server rate replaces the provisional rate"), from this or any other device. The first
 * call for a group only sets the cursor, so the history of a group never makes a notice.
 */
async function noteRateChanges(db: BalanceDb, groupId: string, confirmed: ProjectionState) {
  const { key, row } = await readRateNotice(db, groupId);
  const head = confirmed.lastSeq;
  if (row !== null && head <= row.cursor) return;
  let changed = row?.changed ?? 0;
  if (row !== null) {
    const range = groupRange(groupId, row.cursor + 1, head);
    for (const e of await db.events
      .where('[group_id+seq]')
      .between(...range)
      .toArray()) {
      if (isRateConfirmation(e) && changedBalances(confirmed, e)) changed += 1;
    }
  }
  await db.meta.put({ key, value: { cursor: head, changed } satisfies RateNoticeRow });
}

/** Entries whose balances a confirmed rate changed since the last OK. 0 for none. */
export async function loadRateNotice(db: BalanceDb, groupId: string): Promise<number> {
  return (await readRateNotice(db, groupId)).row?.changed ?? 0;
}

/** "OK" on the rate notice. Keeps the cursor. */
export async function dismissRateNotice(db: BalanceDb, groupId: string): Promise<void> {
  await db.transaction('rw', ['meta'], async (tx) => {
    const { key, row } = await readRateNotice(tx, groupId);
    if (row !== null) await tx.meta.put({ key, value: { ...row, changed: 0 } });
  });
}

/** The hook the sync engine calls after each pull. */
export function createRateHook(deps: RateHookDeps = {}): AfterPullHook {
  return async (ctx) => {
    await runRateHook(ctx, deps);
  };
}
