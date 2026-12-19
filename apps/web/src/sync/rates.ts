import { groupRange, type BalanceDb } from '../db/store';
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
import { type GroupAuth, fetchRates as defaultFetchRates, type FetchRates } from '../api/client';
import { isRecord } from '../db/record';
import { getDeviceId } from '../db/identity';
import { saveEvent } from '../features/expenses/data';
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
import { buildEnvelope } from '../group/events';
import { loadConfirmedState, loadState } from '../group/local';
import { RATE_NOTICE_KEY_PREFIX } from './constants';
import { isRateConfirmation, loadRateRefused, rateRefusedKey } from './outbox';

/** Days of rates a routine refresh asks for, ending today: what an offline device can use (D13). */
const RATE_CACHE_DAYS = 31;
const RATE_REFRESH_MS = 6 * 60 * 60_000;
/** While a provisional rate waits: the server's `max-age` on rates, so no reply is stale. */
export const RATE_PENDING_REFRESH_MS = RATES_MAX_AGE_SECONDS * 1000;
const RATE_MAX_REQUESTS_PER_REFRESH = 3;
const RATE_REFRESHED_AT_KEY = 'fx_rates_refreshed_at';
/**
 * Wait before planning again after a `RATE_MISMATCH` or `RATE_UNAVAILABLE` refusal while the
 * rate cache is unchanged; else every pull would plan and be refused again.
 */
export const RATE_REFUSED_BACKOFF_MS = 60 * 60_000;

/** Runs after every pull, inside the sync lock. It must not throw. */
export type AfterPullHook = (ctx: {
  db: BalanceDb;
  groupId: string;
  auth: GroupAuth;
}) => Promise<void>;
type AfterPullContext = Parameters<AfterPullHook>[0];

interface RateHookDeps {
  fetchRates?: FetchRates;
  now?: () => number;
}

/** Dates of provisional expenses and settlements: they wait for a final rate. */
function provisionalDates(state: ProjectionState): string[] {
  const records = [
    ...Object.values(state.expenses).map((r) => ({ ...r, date: r.data.expense_date })),
    ...Object.values(state.settlements).map((r) => ({ ...r, date: r.data.settled_date })),
  ];
  const waiting = records.filter((r) => !r.deleted && r.data.rate_source === 'provisional');
  return [...new Set(waiting.map((r) => r.date))];
}

/**
 * The routine window ending today, then each provisional date with its look-back days and the
 * days after it up to today (a final rate needs a later published day). Newest first.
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

/** Refreshes the rate cache when due. The attempt time is saved first: a failing server waits. */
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
      break;
    }
  }
  if (fetched > 0) await pruneRates(db, today);
  return fetched;
}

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
 * Queues the rate confirmations of the group (D13, 04 Algorithms 4.5), planned on the state with
 * the outbox on top. A device without a selected member writes nothing (D02).
 */
async function queueConfirmations(
  db: BalanceDb,
  groupId: string,
  state: ProjectionState,
  now: number,
): Promise<number> {
  if (countProvisionalRates(state) === 0) return 0;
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

/** Refreshes the cache, queues confirmations, notes changed balances. Never throws. */
export async function runRateHook(ctx: AfterPullContext, deps: RateHookDeps = {}) {
  const { db, groupId } = ctx;
  const now = (deps.now ?? Date.now)();
  const result = { fetched: 0, queued: 0 };
  try {
    const state = await loadState(groupId, db);
    result.fetched = await refreshCache(db, state, deps.fetchRates ?? defaultFetchRates, now);
    result.queued = await queueConfirmations(db, groupId, state, now);
    await noteRateChanges(db, groupId, await loadConfirmedState(groupId, db));
  } catch {
    // Skip this run; the next sync run tries again.
  }
  return result;
}

/** `cursor`: highest seq checked. `changed`: entries a confirmed rate changed since the last OK. */
interface RateNoticeRow {
  cursor: number;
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

/** The confirmation changed the base amount of its entity: balances moved. */
function changedBalances(state: ProjectionState, event: StoredEvent): boolean {
  const revisions = state.history[event.entity_id] ?? [];
  const i = revisions.findIndex((r) => r.record.lastEventId === event.id);
  return i > 0 && baseAmountOf(revisions[i]) !== baseAmountOf(revisions[i - 1]);
}

/**
 * Counts stored rate confirmations after the notice cursor that changed balances (D13), from any
 * device. The first call only sets the cursor: the history of a group never makes a notice.
 */
async function noteRateChanges(db: BalanceDb, groupId: string, confirmed: ProjectionState) {
  const { key, row } = await readRateNotice(db, groupId);
  const head = confirmed.lastSeq;
  if (row !== null && head <= row.cursor) return;
  let changed = row?.changed ?? 0;
  if (row !== null) {
    const range = groupRange(groupId, row.cursor + 1, head);
    for (const e of await db.events.select('[group_id+seq]', range)) {
      if (isRateConfirmation(e) && changedBalances(confirmed, e)) changed += 1;
    }
  }
  await db.meta.put({ key, value: { cursor: head, changed } satisfies RateNoticeRow });
}

export async function loadRateNotice(db: BalanceDb, groupId: string): Promise<number> {
  return (await readRateNotice(db, groupId)).row?.changed ?? 0;
}

/** "OK" on the rate notice. */
export async function dismissRateNotice(db: BalanceDb, groupId: string): Promise<void> {
  await db.transaction('rw', ['meta'], async (tx) => {
    const { key, row } = await readRateNotice(tx, groupId);
    if (row !== null) await tx.meta.put({ key, value: { ...row, changed: 0 } });
  });
}

export function createRateHook(deps: RateHookDeps = {}): AfterPullHook {
  return async (ctx) => {
    await runRateHook(ctx, deps);
  };
}
