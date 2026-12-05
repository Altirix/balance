import {
  applyPending,
  countProvisionalRates,
  planRateConfirmations,
  type ProjectionState,
  type RateConfirmationBody,
} from '@balance/core';
import { ClientEvent } from '@balance/schema';
import type { GroupAuth } from '../api/client';
import { fetchRates as defaultFetchRates, type FetchRates } from '../api/rates';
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
import {
  RATE_CACHE_DAYS,
  RATE_LOOKBACK_DAYS,
  RATE_MAX_REQUESTS_PER_REFRESH,
  RATE_PENDING_REFRESH_MS,
  RATE_REFRESH_MS,
  RATE_REFRESHED_AT_KEY,
} from '../fx/constants';
import { buildEnvelope } from '../group/envelope';
import { loadConfirmedState, loadState } from '../group/local';
import { RATE_REFUSED_BACKOFF_MS } from './constants';
import { loadRateRefused, rateRefusedKey } from './outbox';
import { noteRateChanges } from './rate-notice';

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
  const dates = new Set<string>();
  for (const r of Object.values(state.expenses)) {
    if (!r.deleted && r.data.rate_source === 'provisional') dates.add(r.data.expense_date);
  }
  for (const r of Object.values(state.settlements)) {
    if (!r.deleted && r.data.rate_source === 'provisional') dates.add(r.data.settled_date);
  }
  return [...dates];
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
    const to = addDays(date, RATE_LOOKBACK_DAYS);
    ranges.push({ from: addDays(date, -RATE_LOOKBACK_DAYS), to: to < today ? to : today });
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
 * One run of the rate hook (M3-04): refresh the cache when due, queue the confirmations of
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

/** The hook the sync engine calls after each pull. */
export function createRateHook(deps: RateHookDeps = {}): AfterPullHook {
  return async (ctx) => {
    await runRateHook(ctx, deps);
  };
}
