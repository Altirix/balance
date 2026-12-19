import { createHash } from 'node:crypto';
import { and, asc, eq, gt, inArray, lte, sql } from 'drizzle-orm';
import {
  checkCommitBeforeWork,
  isBatchMemberEvent,
  isRecord,
  ProjectionBuilder,
  ProjectionError,
  providerRateClaim,
  receiptAssigneeEntries,
  repeatsRollback,
  stampEvent,
  type AppliedEvent,
  type ProjectionState,
} from '@balance/core';
import {
  BATCH_COMMIT_UNIT_BYTES,
  DEFAULT_MAX_BATCH_BYTES,
  DEFAULT_MAX_OPEN_BATCHES_PER_GROUP,
  DEFAULT_MAX_RATE_LOOKUPS_PER_PUSH,
  DEFAULT_OPEN_BATCH_MAX_AGE_DAYS,
  MAX_IMPORT_BATCH_EVENTS,
  MAX_PULL_LIMIT,
  MAX_PUSH_EVENTS,
  MAX_PUSH_REASON_LENGTH,
  type ClientEvent,
  type PushErrorCode,
  type StoredEvent,
} from '@balance/schema';
import { CATEGORY_LIMIT_REASON, customCategoryLimitReached } from '../categories/limit';
import {
  ATTACHMENT_IN_BATCH_REASON,
  ATTACHMENT_LIMIT_REASON,
  ATTACHMENT_MISSING_REASON,
  attachmentInBatch,
  markRemovedAttachments,
  missingAttachmentEvents,
  ownerPhotoLimitReached,
} from '../attachments/presence';
import { MEMBER_LOCKED_REASON, memberLockProblem, readMemberLocks } from './member-access';
import { tokenHashesEqual } from '../auth/token';
import { Refusal, refuse } from '../http/errors';
import type { InstanceGuard } from '../security/instance';
import type { TakeResult } from '../security/rate-limit';
import { checkBatchBytes, checkQuota, eventStorageBytes, type GroupQuota } from '../security/quota';
import {
  RATE_MISMATCH_REASON,
  RATE_UNAVAILABLE_REASON,
  ServerRateCheck,
  type RateQuoteDirectory,
} from '../sync/rate-check';
import type { RefusedCommits } from '../sync/refused-commits';
import type { GroupStateLoader, LoadedGroupState } from '../sync/state-loader';
import type { Database, Transaction } from './client';
import {
  claimKey,
  occurrenceClaim,
  OCCURRENCE_EXISTS_REASON,
  recordOccurrences,
  syncRecurringBills,
  takenOccurrences,
  type OccurrenceClaim,
} from './recurring';
import {
  assertCredentials,
  isDeletedGroupId,
  isDeletedGroupToken,
  lockGroupRow,
  type RequestCredentials,
} from './group-security';
import { notifyGroupHead } from './head-notify';
import { devices, events, groups, type EventRow } from './schema/index';
import { isInputDataError, isStorable, UNSTORABLE_REASON } from './storable';

export type { Transaction } from './client';
export { rowToStoredEvent, toStoredEventJson } from './stored-event';

export interface AppendResult {
  id: string;
  status: 'inserted' | 'duplicate' | 'id_reuse' | 'invalid' | 'aborted';
  seq: number | null;
  conflict: boolean;
  code: PushErrorCode | null;
  reason: string | null;
  event: EventRow | null;
}

/** Required, so no caller skips the credential check (R2); the server (D18) has none. */
type ClientCaller = {
  kind: 'client';
  credentials: RequestCredentials;
  accountSessionHash?: Uint8Array | null;
};

export const SERVER_CALLER = Object.freeze({ kind: 'server' } as const);

interface AppendBase {
  loader: GroupStateLoader;
  quota?: GroupQuota;
  instance?: InstanceGuard;
  refusedCommits?: RefusedCommits;
  rateQuotes?: RateQuoteDirectory;
  maxRateLookups?: number;
}

/** Only the server allows system authors (D18, D29); spent work (T1, S1, U1) is `rate_limited`. */
export type AppendOptions = AppendBase &
  (
    | {
        caller: ClientCaller;
        allowSystemAuthor?: false;
        commitWork?: (units: number) => TakeResult;
        receiptWork?: (units: number) => TakeResult;
      }
    | {
        caller: typeof SERVER_CALLER;
        allowSystemAuthor?: boolean;
        commitWork?: undefined;
        receiptWork?: undefined;
      }
  );

export interface AppendOutcome {
  results: AppendResult[];
  headSeq: number;
  loaded: LoadedGroupState;
  newBytes: number;
}

/** Rolls the append back; `results` has a verdict for every event. */
export class EventsRejectedError extends Error {
  constructor(
    readonly results: AppendResult[],
    readonly headSeq: number,
  ) {
    super('Events were rejected; nothing was stored');
    this.name = 'EventsRejectedError';
  }
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isRecord(value)) {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** A reused event ID with any changed client field is `id_reuse` (I03). */
function hashClientEvent(event: ClientEvent): Uint8Array {
  return new Uint8Array(createHash('sha256').update(canonicalJson(event), 'utf8').digest());
}

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

function storedResult(
  id: string,
  status: 'inserted' | 'duplicate',
  at: { seq: number; conflict: boolean },
  event: EventRow | null,
): AppendResult {
  return { id, status, seq: at.seq, conflict: at.conflict, code: null, reason: null, event };
}

function failure(
  id: string,
  status: 'id_reuse' | 'invalid' | 'aborted',
  code: PushErrorCode,
  reason: string,
): AppendResult {
  const text = reason.slice(0, MAX_PUSH_REASON_LENGTH);
  return { id, status, seq: null, conflict: false, code, reason: text, event: null };
}

const invalid = (id: string, code: PushErrorCode, reason: string) =>
  failure(id, 'invalid', code, reason);

/** IDs are global: another group's ID gets the same words, so nothing leaks (F14). */
const idReuse = (id: string) =>
  failure(id, 'id_reuse', 'ID_REUSE', 'Event ID already used for a different event');

/** A per-event result, never a 500 (F6). */
const unstorable = (id: string) => invalid(id, 'INVARIANT_VIOLATION', UNSTORABLE_REASON);

export const ABORTED_REASON = 'Not stored: another event in this push failed';

const aborted = (id: string) => failure(id, 'aborted', 'ABORTED', ABORTED_REASON);

const BATCH_OPEN_LIMIT_REASON =
  'This group has too many unfinished imports. Finish or roll back one first.';
const BATCH_ROLLED_BACK_REASON = 'This import is already rolled back.';
const BATCH_BYTES_LIMIT_REASON = 'This import is too large for one batch. Import a smaller file.';

const MS_PER_DAY = 86_400_000;

/** A stale batch does not count, so an abandoned import never blocks the group (T3). */
function opensBatchOverLimit(
  state: ProjectionState,
  e: ClientEvent,
  maxOpen: number,
  staleBefore: number,
): boolean {
  if (!isBatchMemberEvent(e)) return false;
  if (state.stagedBatches[e.batch_id] !== undefined || state.batches[e.batch_id] !== undefined) {
    return false;
  }
  let open = 0;
  for (const staged of Object.values(state.stagedBatches)) {
    const last = staged.at(-1);
    const ts = last !== undefined && 'server_ts' in last ? last.server_ts : undefined;
    if (typeof ts !== 'string' || Date.parse(ts) >= staleBefore) open += 1;
  }
  return open >= maxOpen;
}

const stagedEventBytes = new WeakMap<AppliedEvent, number>();

function stagedBatchBytes(staged: readonly AppliedEvent[] | undefined): number {
  let total = 0;
  for (const event of staged ?? []) {
    let bytes = stagedEventBytes.get(event);
    if (bytes === undefined) {
      bytes = eventStorageBytes(event.payload);
      stagedEventBytes.set(event, bytes);
    }
    total += bytes;
  }
  return total;
}

/** Import commit work (T1): one unit per staged event or per `BATCH_COMMIT_UNIT_BYTES`, capped. */
export function commitWorkUnits(eventCount: number, stagedBytes: number): number {
  const byBytes = Math.ceil(stagedBytes / BATCH_COMMIT_UNIT_BYTES);
  return Math.min(MAX_IMPORT_BATCH_EVENTS, Math.max(eventCount, byBytes));
}

export function commitEventUnits(event: ClientEvent): number {
  if (event.type !== 'import.committed') return 0;
  return Math.min(event.payload.event_count, MAX_IMPORT_BATCH_EVENTS);
}

/** Receipt work (U1): the fold derives the whole receipt, so it costs its assignee entries. */
export function receiptWorkUnits(state: ProjectionState, e: ClientEvent): number {
  if (e.type !== 'expense.items_assigned') return 0;
  const split = state.expenses[e.entity_id]?.data.split;
  if (split?.method !== 'item') return 1;
  return Math.max(1, receiptAssigneeEntries(split.inputs));
}

/** A rollback of a committed batch writes every entity again (S1). */
function rollbackWorkUnits(state: ProjectionState, e: ClientEvent): number {
  if (e.type !== 'batch.rolled_back') return 0;
  return state.batches[e.entity_id]?.entities.length ?? 0;
}

/** What core does not check: the group, and the author (D29). */
function envelopeProblem(
  state: ProjectionState,
  groupId: string,
  e: ClientEvent,
  allowSystemAuthor: boolean,
): AppendResult | null {
  if (e.group_id !== groupId) {
    return invalid(e.id, 'WRONG_GROUP', 'group_id does not match the group of the token');
  }
  if (e.author_kind === 'system') {
    return allowSystemAuthor
      ? null
      : invalid(e.id, 'SYSTEM_AUTHOR', 'Only the server writes system events');
  }
  const author = e.author_member_id;
  if (author !== null && state.members[author] !== undefined) return null;
  if (e.type === 'member.added' && String(e.entity_id) === author) return null;
  if (e.type === 'group.created' && state.group === null) return null;
  return invalid(e.id, 'AUTHOR_NOT_MEMBER', 'Author is not a member of the group');
}

function projectionFailure(e: ClientEvent, err: ProjectionError): AppendResult {
  const prefix = `${err.code}: `;
  const reason = err.message.startsWith(prefix) ? err.message.slice(prefix.length) : err.message;
  return invalid(e.id, err.code satisfies PushErrorCode, reason);
}

function abortPlanned(results: AppendResult[], plannedIds: ReadonlySet<string>): AppendResult[] {
  return results.map((r) =>
    (r.status === 'inserted' || r.status === 'duplicate') && plannedIds.has(r.id)
      ? aborted(r.id)
      : r,
  );
}

type LockedGroup = NonNullable<Awaited<ReturnType<typeof lockGroupRow>>>;

interface PlannedInsert {
  event: ClientEvent;
  hash: Uint8Array;
  version: number;
  conflict: boolean;
}

interface PushPlan {
  readonly groupId: string;
  readonly group: LockedGroup;
  readonly options: AppendOptions;
  /** One working copy for the whole push (F2). */
  readonly builder: ProjectionBuilder;
  readonly known: ReadonlyMap<string, EventRow>;
  /** Run dates that already have an expense (I13). */
  readonly taken: ReadonlySet<string>;
  /** `attachment.added` events whose file is not in the ledger (S5). */
  readonly missingFiles: ReadonlySet<string>;
  readonly memberLocks: Awaited<ReturnType<typeof readMemberLocks>>;
  readonly rateCheck: ServerRateCheck | null;
  readonly maxOpenBatches: number;
  readonly maxBatchBytes: number;
  readonly staleBefore: number;
  readonly serverTs: string;
  readonly batchBytes: Map<string, number>;
  readonly planned: Map<string, { hash: Uint8Array; seq: number; conflict: boolean }>;
  readonly claims: Map<string, OccurrenceClaim>;
  readonly toInsert: PlannedInsert[];
  head: number;
  failed: boolean;
}

function bytesOfBatch(plan: PushPlan, batchId: string): number {
  let bytes = plan.batchBytes.get(batchId);
  if (bytes === undefined) {
    bytes = stagedBatchBytes(plan.builder.state.stagedBatches[batchId]);
    plan.batchBytes.set(batchId, bytes);
  }
  return bytes;
}

function repeatResult(plan: PushPlan, e: ClientEvent, hash: Uint8Array): AppendResult | null {
  const prior = plan.known.get(e.id);
  if (prior !== undefined) {
    if (prior.groupId !== plan.groupId || !sameBytes(prior.payloadHash, hash)) return idReuse(e.id);
    return storedResult(e.id, 'duplicate', prior, prior);
  }
  const twin = plan.planned.get(e.id);
  if (twin === undefined) return null;
  return sameBytes(twin.hash, hash) ? storedResult(e.id, 'duplicate', twin, null) : idReuse(e.id);
}

function cheapFailure(plan: PushPlan, e: ClientEvent): AppendResult | null {
  if (!isStorable(e)) return unstorable(e.id);
  const state = plan.builder.state;
  const problem = envelopeProblem(state, plan.groupId, e, plan.options.allowSystemAuthor ?? false);
  if (problem !== null) return problem;
  const lock = plan.memberLocks === null ? null : memberLockProblem(plan.memberLocks, e);
  // Writing as a locked member needs its account: the whole push waits for a sign-in (D52).
  if (lock === 'account') refuse('account_required');
  const refused = (code: PushErrorCode, reason: string) => invalid(e.id, code, reason);
  if (lock === 'member') return refused('MEMBER_LOCKED', MEMBER_LOCKED_REASON);
  if (plan.missingFiles.has(e.id)) return refused('ATTACHMENT_MISSING', ATTACHMENT_MISSING_REASON);
  if (attachmentInBatch(e)) return refused('BATCH_INVALID', ATTACHMENT_IN_BATCH_REASON);
  if (ownerPhotoLimitReached(state, e)) return refused('ATTACHMENT_LIMIT', ATTACHMENT_LIMIT_REASON);
  if (customCategoryLimitReached(state, e)) return refused('CATEGORY_LIMIT', CATEGORY_LIMIT_REASON);
  if (opensBatchOverLimit(state, e, plan.maxOpenBatches, plan.staleBefore)) {
    return refused('BATCH_OPEN_LIMIT', BATCH_OPEN_LIMIT_REASON);
  }
  if (
    isBatchMemberEvent(e) &&
    bytesOfBatch(plan, e.batch_id) + eventStorageBytes(e.payload) > plan.maxBatchBytes
  ) {
    return refused('BATCH_SIZE_LIMIT', BATCH_BYTES_LIMIT_REASON);
  }
  // A repeat would rewrite the whole batch for nothing (S1); a stored repeat still folds.
  if (repeatsRollback(state, e)) return refused('BATCH_INVALID', BATCH_ROLLED_BACK_REASON);
  return null;
}

/** A provider rate claim the rate table does not back (S3). */
async function rateFailure(plan: PushPlan, e: ClientEvent): Promise<AppendResult | null> {
  // A failed push stores nothing, so it reads no more rate claims (M4 review, T5).
  if (plan.rateCheck === null || plan.failed) return null;
  const claim = providerRateClaim(plan.builder.state, e);
  if (claim === null) return null;
  const verdict = await plan.rateCheck.verdict(claim);
  if (verdict === 'ok') return null;
  const reason = verdict === 'RATE_MISMATCH' ? RATE_MISMATCH_REASON : RATE_UNAVAILABLE_REASON;
  return invalid(e.id, verdict, reason);
}

function pay(budget: ((units: number) => TakeResult) | undefined, units: number): void {
  if (units <= 0 || budget === undefined) return;
  const paid = budget(units);
  if (!paid.allowed) throw new Refusal('rate_limited', paid.retryAfterSeconds);
}

/** A refusal at this head is answered from memory; cheap checks run before work is charged (T1). */
function commitFailure(plan: PushPlan, e: ClientEvent, stored: StoredEvent): AppendResult | null {
  if (stored.type !== 'import.committed') return null;
  const { groupId, group, options } = plan;
  const known = options.refusedCommits?.get(groupId, stored.entity_id, group.headSeq);
  if (known !== undefined && known !== null) return invalid(e.id, known.code, known.reason);
  try {
    checkCommitBeforeWork(plan.builder.state, stored);
  } catch (err) {
    if (!(err instanceof ProjectionError)) throw err;
    return projectionFailure(e, err);
  }
  const units = commitWorkUnits(stored.payload.event_count, bytesOfBatch(plan, stored.entity_id));
  pay(options.commitWork, units - commitEventUnits(e));
  return null;
}

function applyFailure(plan: PushPlan, e: ClientEvent, stored: StoredEvent): AppendResult | null {
  try {
    plan.builder.apply(stored);
    return null;
  } catch (err) {
    if (!(err instanceof ProjectionError)) throw err;
    const result = projectionFailure(e, err);
    // A staged event failed (not a check of the commit itself): remember it for this head.
    if (stored.type === 'import.committed' && err.eventId !== stored.id && result.code !== null) {
      plan.options.refusedCommits?.remember(plan.groupId, stored.entity_id, plan.group.headSeq, {
        code: result.code,
        reason: result.reason ?? '',
      });
    }
    return result;
  }
}

async function planEvent(plan: PushPlan, e: ClientEvent): Promise<AppendResult> {
  const hash = hashClientEvent(e);
  const repeat = repeatResult(plan, e, hash);
  if (repeat !== null) return repeat;
  const refused = cheapFailure(plan, e) ?? (await rateFailure(plan, e));
  if (refused !== null) return refused;
  const claim = occurrenceClaim(e);
  const key = claim === null ? null : claimKey(claim.billId, claim.occurrenceDate);
  if (key !== null && (plan.taken.has(key) || plan.claims.has(key))) {
    return invalid(e.id, 'INVARIANT_VIOLATION', OCCURRENCE_EXISTS_REASON);
  }
  const stored = stampEvent(plan.builder.state, e, { seq: plan.head + 1, serverTs: plan.serverTs });
  const commitRefused = commitFailure(plan, e, stored);
  if (commitRefused !== null) return commitRefused;
  pay(plan.options.receiptWork, receiptWorkUnits(plan.builder.state, e));
  pay(plan.options.commitWork, rollbackWorkUnits(plan.builder.state, e));
  const applied = applyFailure(plan, e, stored);
  if (applied !== null) return applied;
  if (isBatchMemberEvent(e)) {
    plan.batchBytes.set(e.batch_id, bytesOfBatch(plan, e.batch_id) + eventStorageBytes(e.payload));
  }
  plan.head = stored.seq;
  if (claim !== null && key !== null) plan.claims.set(key, claim);
  plan.planned.set(e.id, { hash, seq: stored.seq, conflict: stored.conflict });
  plan.toInsert.push({ event: e, hash, version: stored.entity_version, conflict: stored.conflict });
  return storedResult(e.id, 'inserted', stored, null);
}

async function insertPlanned(
  tx: Transaction,
  groupId: string,
  headSeq: number,
  toInsert: readonly PlannedInsert[],
  results: readonly AppendResult[],
): Promise<Map<string, EventRow>> {
  const plannedIds = new Set(toInsert.map((i) => i.event.id));
  const reject = (verdict: AppendResult): never => {
    const marked = abortPlanned([...results], plannedIds);
    throw new EventsRejectedError(
      marked.map((r) => (r.id === verdict.id ? verdict : r)),
      headSeq,
    );
  };
  const rows = new Map<string, EventRow>();
  let seq = headSeq;
  for (const { event: e, hash, version, conflict } of toInsert) {
    seq += 1;
    let row: EventRow | undefined;
    try {
      [row] = await tx
        .insert(events)
        .values({
          id: e.id,
          groupId,
          seq,
          type: e.type,
          entityType: e.entity_type,
          entityId: e.entity_id,
          baseVersion: e.base_version,
          entityVersion: version,
          authorKind: e.author_kind,
          authorMemberId: e.author_member_id,
          deviceId: e.device_id,
          batchId: e.batch_id,
          clientTs: new Date(e.client_ts),
          conflict,
          schemaVersion: e.schema_version,
          payload: e.payload,
          payloadHash: hash,
        })
        .onConflictDoNothing({ target: events.id })
        .returning();
    } catch (err) {
      // Backstop for what `isStorable` does not know: a data exception is this event's fault.
      if (!isInputDataError(err)) throw err;
      return reject(unstorable(e.id));
    }
    // Another group's transaction stored this ID after the lookup (I03).
    if (row === undefined) return reject(idReuse(e.id));
    rows.set(row.id, row);
  }
  return rows;
}

async function advanceHead(
  tx: Transaction,
  plan: PushPlan,
  before: ProjectionState,
  after: ProjectionState,
  newBytes: number,
): Promise<void> {
  const { groupId, group, head } = plan;
  // Worker tables (D18).
  await recordOccurrences(tx, groupId, [...plan.claims.values()]);
  await syncRecurringBills(tx, groupId, before, after);
  // Only member events are activity for the inactive group rule (O3); activity ends a warning.
  const memberActivity = plan.toInsert.some((i) => i.event.author_kind === 'member');
  await tx
    .update(groups)
    .set({
      headSeq: head,
      storageBytes: group.storageBytes + newBytes,
      ...(memberActivity ? { lastActivityAt: sql`now()`, retentionWarnedAt: null } : {}),
    })
    .where(eq(groups.id, groupId));
  // Open streams hear of the new head after the commit (D08).
  await notifyGroupHead(tx, groupId, head);
}

/** Checks each event with the core reducer under the row lock, then inserts (D06, D07, I02). */
export async function appendInTransaction(
  tx: Transaction,
  groupId: string,
  clientEvents: readonly ClientEvent[],
  options: AppendOptions,
): Promise<AppendOutcome> {
  if (clientEvents.length > MAX_PUSH_EVENTS) {
    throw new Error(`A push holds at most ${MAX_PUSH_EVENTS} events`);
  }
  if (options.quota !== undefined) {
    checkBatchBytes(
      options.quota,
      clientEvents.map((e) => e.payload),
    );
  }
  // The row lock serialises appends of one group (I02).
  const group = (await lockGroupRow(tx, groupId)) ?? refuse('group_not_found');
  // A group delete in progress (D27, O3): nothing more is stored, also not by the worker.
  if (group.deletedAt !== null) refuse('group_deleted');
  const client = options.caller.kind === 'client' ? options.caller : null;
  if (client !== null) await assertCredentials(tx, groupId, group, client.credentials);
  // Read under the row lock, so a link or unlink that commits meanwhile is seen (D52).
  const memberLocks =
    client === null ? null : await readMemberLocks(tx, groupId, client.accountSessionHash ?? null);
  const ids = [...new Set(clientEvents.map((e) => e.id))];
  const knownRows =
    ids.length === 0 ? [] : await tx.select().from(events).where(inArray(events.id, ids));
  const known = new Map(knownRows.map((row) => [row.id, row]));
  const fresh = clientEvents.filter((e) => !known.has(e.id));
  const taken = await takenOccurrences(
    tx,
    groupId,
    fresh.flatMap((e) => occurrenceClaim(e) ?? []),
  );
  const missingFiles = await missingAttachmentEvents(tx, groupId, fresh);
  // Member rate claims are checked against the rate table (S3).
  const rateCheck =
    client === null
      ? null
      : new ServerRateCheck(tx, {
          maxLookups: options.maxRateLookups ?? DEFAULT_MAX_RATE_LOOKUPS_PER_PUSH,
          quotes: options.rateQuotes,
        });
  const serverTs = new Date().toISOString();
  const maxAgeDays = options.quota?.openBatchMaxAgeDays ?? DEFAULT_OPEN_BATCH_MAX_AGE_DAYS;
  const loaded = await options.loader.load(tx, groupId, group.headSeq);
  const plan: PushPlan = {
    groupId,
    group,
    options,
    builder: new ProjectionBuilder(loaded.state),
    known,
    taken,
    missingFiles,
    memberLocks,
    rateCheck,
    maxOpenBatches: options.quota?.maxOpenBatchesPerGroup ?? DEFAULT_MAX_OPEN_BATCHES_PER_GROUP,
    maxBatchBytes: options.quota?.maxBatchBytes ?? DEFAULT_MAX_BATCH_BYTES,
    serverTs,
    staleBefore: Date.parse(serverTs) - maxAgeDays * MS_PER_DAY,
    batchBytes: new Map(),
    planned: new Map(),
    claims: new Map(),
    toInsert: [],
    head: group.headSeq,
    failed: false,
  };

  let results: AppendResult[] = [];
  for (const e of clientEvents) {
    const result = await planEvent(plan, e);
    plan.failed ||= result.status !== 'inserted' && result.status !== 'duplicate';
    results.push(result);
  }
  if (plan.failed) {
    throw new EventsRejectedError(
      abortPlanned(results, new Set(plan.planned.keys())),
      group.headSeq,
    );
  }

  const { toInsert } = plan;
  const newBytes = toInsert.reduce((sum, i) => sum + eventStorageBytes(i.event.payload), 0);
  if (options.quota !== undefined) {
    checkQuota(options.quota, {
      headSeq: group.headSeq,
      storageBytes: group.storageBytes,
      membersBefore: Object.keys(loaded.state.members).length,
      membersAfter: Object.keys(plan.builder.state.members).length,
      newEvents: toInsert.length,
      newBytes,
    });
  }
  await options.instance?.assertCanStore(tx, newBytes);

  const rows = await insertPlanned(tx, groupId, group.headSeq, toInsert, results);
  results = results.map((r) => ({ ...r, event: r.event ?? rows.get(r.id) ?? null }));

  const state = plan.builder.finish();
  // A removed photo is no longer served and leaves storage after its retention (S6).
  await markRemovedAttachments(
    tx,
    groupId,
    toInsert.map((i) => i.event),
    state,
  );
  if (plan.head !== group.headSeq) await advanceHead(tx, plan, loaded.state, state, newBytes);
  const headEventId = toInsert.at(-1)?.event.id ?? loaded.headEventId;
  return { results, headSeq: plan.head, loaded: { state, headEventId }, newBytes };
}

export async function appendEvents(
  db: Database,
  groupId: string,
  clientEvents: readonly ClientEvent[],
  options: AppendOptions,
): Promise<{ accepted: boolean; results: AppendResult[]; headSeq: number }> {
  try {
    const out = await db.transaction((tx) =>
      appendInTransaction(tx, groupId, clientEvents, options),
    );
    options.loader.remember(groupId, out.loaded);
    options.instance?.recordCommitted({ groups: 0, bytes: out.newBytes });
    return { accepted: true, results: out.results, headSeq: out.headSeq };
  } catch (err) {
    if (err instanceof EventsRejectedError) {
      return { accepted: false, results: err.results, headSeq: err.headSeq };
    }
    throw err;
  }
}

export interface CreateGroupInput {
  tokenHash: Uint8Array;
  event: ClientEvent;
  followUp?: readonly ClientEvent[];
  device?: { deviceId: string; memberId: string; date: string };
  demo?: boolean;
}

export async function createGroupWithEvents(
  db: Database,
  input: CreateGroupInput,
  options: AppendBase,
): Promise<AppendResult[]> {
  const out = await db.transaction((tx) => createGroupInTransaction(tx, input, options));
  rememberCreated(input, out, options);
  return out.results;
}

export function rememberCreated(
  input: CreateGroupInput,
  out: AppendOutcome,
  options: AppendBase,
): void {
  options.loader.remember(input.event.group_id, out.loaded);
  options.instance?.recordCommitted({ groups: 1, bytes: out.newBytes });
}

export async function createGroupInTransaction(
  tx: Transaction,
  input: CreateGroupInput,
  options: AppendBase,
): Promise<AppendOutcome> {
  const { event, tokenHash, followUp = [], device } = input;
  if (event.type !== 'group.created') {
    throw new TypeError('createGroupWithEvents needs a group.created event');
  }
  // The group row copies fields of the first event, so check storability before any insert.
  const all = [event, ...followUp];
  if (!all.every(isStorable)) {
    throw new EventsRejectedError(
      all.map((e) => (isStorable(e) ? aborted(e.id) : unstorable(e.id))),
      0,
    );
  }
  // A deleted group's ID and token are never reused (D27): a late device gets 410 (T6, T10).
  if ((await isDeletedGroupId(tx, event.group_id)) || (await isDeletedGroupToken(tx, tokenHash))) {
    refuse('group_exists');
  }
  await options.instance?.assertCanCreateGroup(tx);
  const created = await tx
    .insert(groups)
    .values({
      id: event.group_id,
      tokenHash,
      name: event.payload.name,
      baseCurrency: event.payload.base_currency,
      timeZone: event.payload.time_zone,
      demo: input.demo === true,
    })
    .onConflictDoNothing()
    .returning({ id: groups.id });
  if (created.length === 0) refuse('group_exists');
  const appended = await appendInTransaction(tx, event.group_id, all, {
    ...options,
    caller: { kind: 'client', credentials: { tokenHash, grantHash: null } },
  });
  if (appended.results.some((r) => r.status !== 'inserted')) {
    throw new EventsRejectedError(appended.results, 0);
  }
  if (device !== undefined) {
    await tx.insert(devices).values({
      groupId: event.group_id,
      deviceId: device.deviceId,
      lastMemberId: device.memberId,
      firstSeen: device.date,
      lastSeen: device.date,
    });
  }
  return appended;
}

/** A retried create whose response was lost: the first results, when token and log match. */
export async function findCreateReplay(
  db: Database,
  groupId: string,
  tokenHash: Uint8Array,
  clientEvents: readonly ClientEvent[],
): Promise<AppendResult[] | null> {
  const [group] = await db
    .select({ tokenHash: groups.tokenHash })
    .from(groups)
    .where(eq(groups.id, groupId))
    .limit(1);
  if (group === undefined || !tokenHashesEqual(group.tokenHash, tokenHash)) return null;
  const ids = clientEvents.map((e) => e.id);
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.groupId, groupId), inArray(events.id, ids)));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const results: AppendResult[] = [];
  for (const [i, e] of clientEvents.entries()) {
    const row = byId.get(e.id);
    if (row === undefined || row.seq !== i + 1) return null;
    if (!sameBytes(row.payloadHash, hashClientEvent(e))) return null;
    results.push(storedResult(row.id, 'inserted', row, row));
  }
  return results;
}

/** The page stops at the head read first, so `hasMore` is exact for that head. */
export async function readEvents(
  db: Database,
  groupId: string,
  afterSeq: number,
  limit: number,
): Promise<{ events: EventRow[]; next: number; hasMore: boolean; headSeq: number }> {
  const size = Math.min(Math.max(Math.trunc(limit), 1), MAX_PULL_LIMIT);
  const [group] = await db
    .select({ headSeq: groups.headSeq })
    .from(groups)
    .where(eq(groups.id, groupId))
    .limit(1);
  if (group === undefined) refuse('group_not_found');
  const rows = await db
    .select()
    .from(events)
    .where(
      and(eq(events.groupId, groupId), gt(events.seq, afterSeq), lte(events.seq, group.headSeq)),
    )
    .orderBy(asc(events.seq))
    .limit(size);
  const next = rows.at(-1)?.seq ?? afterSeq;
  return { events: rows, next, hasMore: next < group.headSeq, headSeq: group.headSeq };
}
