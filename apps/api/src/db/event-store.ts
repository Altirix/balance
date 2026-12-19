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
  type ProjectionErrorCode,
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
import {
  AccountRequiredError,
  type MemberLockView,
  MEMBER_LOCKED_REASON,
  memberLockProblem,
  readMemberLocks,
} from '../db/member-access';
import { tokenHashesEqual } from '../auth/token';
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
import { isDeletedGroupId, isDeletedGroupToken } from './group-delete';
import { assertCredentials, GroupDeletedError, type RequestCredentials } from './group-security';
import { notifyGroupHead } from './head-notify';
import { devices, events, groups, type EventRow } from './schema/index';
import { isInputDataError, isStorable, UNSTORABLE_REASON } from './storable';
import { lockGroupRow } from './group-security';

export type { Transaction } from './client';
export { rowToStoredEvent, toStoredEventJson } from './stored-event';

/** Largest page that `readEvents` returns: the pull limit of packages/schema. */
export const MAX_READ_LIMIT = MAX_PULL_LIMIT;

/** Store status for one pushed event; the push statuses that the store decides. */
type AppendStatus = 'inserted' | 'duplicate' | 'id_reuse' | 'invalid' | 'aborted';

/** Result for one pushed event, in push order. `event` is the stored row for `inserted` and `duplicate`. */
export interface AppendResult {
  id: string;
  status: AppendStatus;
  seq: number | null;
  conflict: boolean;
  code: PushErrorCode | null;
  reason: string | null;
  event: EventRow | null;
}

/**
 * Who asks for an append (PIN review, R2). Required, so no caller skips the credential check by leaving
 * something out.
 *
 * | Kind | Used by | Under the group row lock |
 * |---|---|---|
 * | `client` | a push or a group create | the token hash and, when the group has a PIN, the grant are checked again |
 * | `server` | the recurring worker, store tests | no client credential to check |
 */
type AppendCaller =
  | {
      kind: 'client';
      credentials: RequestCredentials;
      /** SHA-256 of the account session of the request (D52), for the member lock checks. */
      accountSessionHash?: Uint8Array | null;
    }
  | { kind: 'server' };

/** The caller of server work: the recurring worker (D18). */
export const SERVER_CALLER = Object.freeze({ kind: 'server' } as const);

/** Dependencies of an append that do not depend on the caller. */
interface AppendBase {
  /** Source of the current group state for semantic validation. */
  loader: GroupStateLoader;
  /**
   * Group quota (D25), enforced after the group row lock, so it cannot be raced. Throws
   * `QuotaExceededError` and the transaction rolls back. Left out, nothing is limited.
   */
  quota?: GroupQuota;
  /**
   * Instance-wide caps (F5): total groups and total stored bytes. Throws `InstanceFullError` and
   * the transaction rolls back. A push that only repeats stored events is never refused. Left
   * out, the instance is not limited.
   */
  instance?: InstanceGuard;
  /** Refused import commits of this process (M4 review, T1). Left out, nothing is remembered. */
  refusedCommits?: RefusedCommits;
  /** Currencies the rate table ever held (M4 review, T5). Left out, every claim reads its window. */
  rateQuotes?: RateQuoteDirectory;
  /** Most rate table window reads for one push (`sync.maxRateLookupsPerPush`). */
  maxRateLookups?: number;
}

/**
 * Dependencies and switches of an append. A client caller can never allow system authors: only
 * the server caller may set `allowSystemAuthor` (D18, D29).
 */
export type AppendOptions = AppendBase &
  (
    | {
        caller: Extract<AppendCaller, { kind: 'client' }>;
        allowSystemAuthor?: false;
        /**
         * Takes extra units of import commit work (M4 review, T1). The route takes `event_count` for
         * each commit before the transaction. Just before a commit applies, the store asks here for
         * what its staged bytes cost on top (`commitWorkUnits`), and before a rollback of a
         * committed batch for its entities, which the rollback rewrites (`rollbackWorkUnits`).
         * Refused: `CommitWorkRefusedError`.
         */
        commitWork?: (units: number) => TakeResult;
        /**
         * Takes units of receipt work (M5 security review, U1): just before an
         * `expense.items_assigned` applies, the assignee entries of its target receipt in the
         * working state, at least 1 (`receiptWorkUnits`). Refused: `ReceiptWorkRefusedError`.
         */
        receiptWork?: (units: number) => TakeResult;
      }
    | {
        caller: Extract<AppendCaller, { kind: 'server' }>;
        allowSystemAuthor?: boolean;
        commitWork?: undefined;
        receiptWork?: undefined;
      }
  );

/** Options of a group create: the caller is the client whose token makes the group. */
export type CreateGroupOptions = AppendBase;

/** Outcome of an append that stored every new event. */
export interface AppendOutcome {
  results: AppendResult[];
  headSeq: number;
  /** Projected state after the append, for the loader cache once the transaction commits. */
  loaded: LoadedGroupState;
  /** Counted bytes (see `eventStorageBytes`) that this append added to the group. */
  newBytes: number;
}

/** Outcome of `appendEvents`: accepted (all new events stored) or rejected (none stored). */
export type PushOutcome =
  | { accepted: true; results: AppendResult[]; headSeq: number }
  | { accepted: false; results: AppendResult[]; headSeq: number };

/** One page of the log for a pull. `next` is the cursor for the following call. */
export interface ReadEventsPage {
  events: EventRow[];
  next: number;
  hasMore: boolean;
  /** Group head seq when the page was read. The page holds no event above it. */
  headSeq: number;
}

export class GroupNotFoundError extends Error {
  constructor() {
    super('Group not found');
    this.name = 'GroupNotFoundError';
  }
}

/**
 * Thrown inside the append transaction when the batch commit budgets cannot pay for the staged
 * bytes of a commit (M4 review, T1). Nothing was applied; the route answers 429 with `Retry-After`.
 */
export class CommitWorkRefusedError extends Error {
  readonly retryAfterSeconds: number;
  constructor(retryAfterSeconds: number) {
    super('Import commit budget is spent');
    this.name = 'CommitWorkRefusedError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * Thrown inside the append transaction when the receipt work budgets cannot pay for an
 * `expense.items_assigned` (M5 security review, U1). Nothing was applied; the route answers
 * 429 with `Retry-After`.
 */
export class ReceiptWorkRefusedError extends Error {
  readonly retryAfterSeconds: number;
  constructor(retryAfterSeconds: number) {
    super('Receipt work budget is spent');
    this.name = 'ReceiptWorkRefusedError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** Thrown when an append gets more events than one push allows. */
class PushTooLargeError extends Error {
  constructor() {
    super(`A push holds at most ${MAX_PUSH_EVENTS} events`);
    this.name = 'PushTooLargeError';
  }
}

/**
 * Thrown inside the append transaction when any event fails, so the transaction rolls back and
 * nothing new is stored. `results` has a result for every event; `headSeq` is the unchanged head.
 */
export class EventsRejectedError extends Error {
  readonly results: AppendResult[];
  readonly headSeq: number;
  constructor(results: AppendResult[], headSeq: number) {
    super('Events were rejected; nothing was stored');
    this.name = 'EventsRejectedError';
    this.results = results;
    this.headSeq = headSeq;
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

/**
 * Value of `events.payload_hash`: SHA-256 of the canonical JSON (sorted keys) of the whole client
 * event, envelope and payload. A reused event ID with any changed client field is `id_reuse` (I03).
 */
function hashClientEvent(event: ClientEvent): Uint8Array {
  return new Uint8Array(createHash('sha256').update(canonicalJson(event), 'utf8').digest());
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** Maps a core projection code to a push code. Fails to compile if the two lists drift. */
function projectionCode(code: ProjectionErrorCode): PushErrorCode {
  return code;
}

function failure(
  id: string,
  status: 'id_reuse' | 'invalid' | 'aborted',
  code: PushErrorCode,
  reason: string,
): AppendResult {
  const text =
    reason.length > MAX_PUSH_REASON_LENGTH ? reason.slice(0, MAX_PUSH_REASON_LENGTH) : reason;
  return { id, status, seq: null, conflict: false, code, reason: text, event: null };
}

/**
 * One reason text for every `id_reuse`. The event ID namespace is global, so an ID that another
 * group stored is refused like a changed event in this group, in the same words. A holder can
 * learn only that the ID is taken somewhere (F14). That is accepted: event IDs are UUIDv7 with 74
 * random bits and are never shown outside their group, so guessing one is not practical, and a
 * probe costs a push request from the budget. Scoping IDs to the group would need a new primary
 * key on the immutable log for no practical gain.
 */
const ID_REUSE_REASON = 'Event ID already used for a different event';
/** The per-event result of an event that the database cannot hold. Never a 500 (F6). */
function unstorable(id: string): AppendResult {
  return failure(id, 'invalid', 'INVARIANT_VIOLATION', UNSTORABLE_REASON);
}

/** The reason of an event that is fine alone but was not stored because another one is not. */
export const ABORTED_REASON = 'Not stored: another event in this push failed';

/** Fixed reason of a batch event that would open one import batch too many. */
const BATCH_OPEN_LIMIT_REASON =
  'This group has too many unfinished imports. Finish or roll back one first.';

/** Fixed reason of a rollback that would only repeat an earlier rollback of the batch (S1). */
const BATCH_ROLLED_BACK_REASON = 'This import is already rolled back.';

/** Fixed reason of a batch event that would take its batch over `quota.maxBatchBytes`. */
const BATCH_BYTES_LIMIT_REASON = 'This import is too large for one batch. Import a smaller file.';

const MS_PER_DAY = 86_400_000;

/** `server_ts` of a staged event in milliseconds, or null when it has none (a pending event). */
function stagedAt(event: AppliedEvent | undefined): number | null {
  const ts = event !== undefined && 'server_ts' in event ? event.server_ts : undefined;
  return typeof ts === 'string' ? Date.parse(ts) : null;
}

/**
 * True when `e` opens a new import batch and the group already has `maxOpen` open batches
 * (batches with staged events and no `import.committed` yet). An open batch whose newest event
 * was stored before `staleBefore` (milliseconds) does not count (M4 review, T3): an abandoned import
 * never blocks the group for good. Core refuses an event of a closed batch itself
 * (`BATCH_INVALID`).
 */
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
    const at = stagedAt(staged.at(-1));
    if (at === null || at >= staleBefore) open += 1;
  }
  return open >= maxOpen;
}

/** Counted bytes of each staged event, by event object. Staged events never change. */
const stagedEventBytes = new WeakMap<AppliedEvent, number>();

/** Counted bytes (`eventStorageBytes`) of the staged events of one batch. */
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

/**
 * Work units of one import commit (M4 review, T1): one for each staged event, or one for each
 * `BATCH_COMMIT_UNIT_BYTES` counted bytes when that is more, at most `MAX_IMPORT_BATCH_EVENTS`.
 */
export function commitWorkUnits(eventCount: number, stagedBytes: number): number {
  const byBytes = Math.ceil(stagedBytes / BATCH_COMMIT_UNIT_BYTES);
  return Math.min(MAX_IMPORT_BATCH_EVENTS, Math.max(eventCount, byBytes));
}

/**
 * Units that a push route takes for its commits before any database work (M4 review, T1): the
 * `event_count` of every `import.committed`, each at most `MAX_IMPORT_BATCH_EVENTS`. Core refuses
 * a commit whose count is not the staged count before any staged event applies, so a commit
 * with a larger count costs nothing more.
 */
export function commitEventUnits(event: ClientEvent): number {
  if (event.type !== 'import.committed') return 0;
  return Math.min(event.payload.event_count, MAX_IMPORT_BATCH_EVENTS);
}

/**
 * Work units of one `expense.items_assigned` (M5 security review, U1): the assignee entries of
 * its target receipt in `state`, at least 1. The fold derives the whole receipt for each such
 * event, so its cost follows the receipt, not the event. Any other event costs 0.
 */
export function receiptWorkUnits(state: ProjectionState, e: ClientEvent): number {
  if (e.type !== 'expense.items_assigned') return 0;
  const split = state.expenses[e.entity_id]?.data.split;
  if (split?.method !== 'item') return 1;
  return Math.max(1, receiptAssigneeEntries(split.inputs));
}

/**
 * Work units of one `batch.rolled_back` (Fable review S1): the entities of its committed batch
 * in `state`, which the rollback writes again, each with a new version and history entry. A
 * rollback of an open batch, and any other event, costs 0.
 */
function rollbackWorkUnits(state: ProjectionState, e: ClientEvent): number {
  if (e.type !== 'batch.rolled_back') return 0;
  return state.batches[e.entity_id]?.entities.length ?? 0;
}

function fromStored(row: EventRow, groupId: string, hash: Uint8Array): AppendResult {
  if (row.groupId === groupId && sameBytes(row.payloadHash, hash)) {
    return {
      id: row.id,
      status: 'duplicate',
      seq: row.seq,
      conflict: row.conflict,
      code: null,
      reason: null,
      event: row,
    };
  }
  return failure(row.id, 'id_reuse', 'ID_REUSE', ID_REUSE_REASON);
}

/**
 * Checks what the core projection does not: the event's group, and its author (D29). A member
 * author must be a member of the group, except in the event that adds that member and in
 * `group.created` (the creator's `member.added` follows it in the same create request).
 */
function envelopeProblem(
  state: ProjectionState,
  groupId: string,
  e: ClientEvent,
  allowSystemAuthor: boolean,
): AppendResult | null {
  if (e.group_id !== groupId) {
    return failure(
      e.id,
      'invalid',
      'WRONG_GROUP',
      'group_id does not match the group of the token',
    );
  }
  if (e.author_kind === 'system') {
    return allowSystemAuthor
      ? null
      : failure(e.id, 'invalid', 'SYSTEM_AUTHOR', 'Only the server writes system events');
  }
  const author = e.author_member_id;
  if (author !== null && state.members[author] !== undefined) return null;
  if (e.type === 'member.added' && String(e.entity_id) === author) return null;
  if (e.type === 'group.created' && state.group === null) return null;
  return failure(e.id, 'invalid', 'AUTHOR_NOT_MEMBER', 'Author is not a member of the group');
}

function projectionFailure(e: ClientEvent, err: ProjectionError): AppendResult {
  const prefix = `${err.code}: `;
  const reason = err.message.startsWith(prefix) ? err.message.slice(prefix.length) : err.message;
  return failure(e.id, 'invalid', projectionCode(err.code), reason);
}

/** Marks every planned insert and in-push duplicate of one as aborted. */
function abortPlanned(results: AppendResult[], plannedIds: ReadonlySet<string>): AppendResult[] {
  return results.map((r) =>
    (r.status === 'inserted' || r.status === 'duplicate') && plannedIds.has(r.id)
      ? failure(r.id, 'aborted', 'ABORTED', ABORTED_REASON)
      : r,
  );
}

/**
 * Locks the group row and checks that the push may store: the group exists, is not being deleted,
 * and the caller's credentials are still the current ones.
 */
async function lockForAppend(tx: Transaction, groupId: string, caller: AppendOptions['caller']) {
  // The row lock serialises appends for one group: head_seq + 1 is gapless (I02), and the state
  // loaded after it stays current until commit.
  const group = await lockGroupRow(tx, groupId);
  if (group === undefined) throw new GroupNotFoundError();
  // A group delete in progress (D27, O3): nothing more is stored, also not by the worker.
  if (group.deletedAt !== null) throw new GroupDeletedError();
  // A push whose headers passed auth before a rotation or a PIN change committed must not store
  // anything after it (PIN review, R2): the body can arrive long after `groupAuth` ran.
  if (caller.kind === 'client') {
    await assertCredentials(tx, groupId, group, caller.credentials);
  }
  return group;
}

type LockedGroup = Awaited<ReturnType<typeof lockForAppend>>;

/** Stored events with the IDs of the push, by ID. */
async function storedById(
  tx: Transaction,
  clientEvents: readonly ClientEvent[],
): Promise<Map<string, EventRow>> {
  const ids = [...new Set(clientEvents.map((e) => e.id))];
  const known = new Map<string, EventRow>();
  if (ids.length > 0) {
    for (const row of await tx.select().from(events).where(inArray(events.id, ids))) {
      known.set(row.id, row);
    }
  }
  return known;
}

/** One event the push will insert. */
interface PlannedInsert {
  event: ClientEvent;
  hash: Uint8Array;
  version: number;
  conflict: boolean;
}

/** Everything one push reads and builds while it checks its events in order. */
interface PushPlan {
  readonly groupId: string;
  readonly group: LockedGroup;
  readonly options: AppendOptions;
  /** One working copy for the whole push (security review F2). */
  readonly builder: ProjectionBuilder;
  readonly known: ReadonlyMap<string, EventRow>;
  /** Run dates of recurring bills that already have an expense (I13). */
  readonly taken: ReadonlySet<string>;
  /** `attachment.added` events whose file is not in the ledger (S5). */
  readonly missingFiles: ReadonlySet<string>;
  /** Members linked to an account (D52); null for server work, which is not checked. */
  readonly memberLocks: MemberLockView | null;
  readonly rateCheck: ServerRateCheck | null;
  readonly maxOpenBatches: number;
  readonly maxBatchBytes: number;
  readonly staleBefore: number;
  readonly serverTs: string;
  /** Counted bytes of each batch this push touches: staged before the push, plus its own events. */
  readonly batchBytes: Map<string, number>;
  readonly planned: Map<string, { hash: Uint8Array; seq: number; conflict: boolean }>;
  readonly claims: Map<string, OccurrenceClaim>;
  readonly toInsert: PlannedInsert[];
  head: number;
  failed: boolean;
}

/** Limits, time and rate check of one push. Read before the state is loaded. */
function pushSettings(tx: Transaction, options: AppendOptions) {
  // Provider rate claims of members are checked against the server rate table (S3). The worker
  // locks its rates from the same table, so its posts are not checked again.
  const rateCheck =
    options.caller.kind === 'client'
      ? new ServerRateCheck(tx, {
          maxLookups: options.maxRateLookups ?? DEFAULT_MAX_RATE_LOOKUPS_PER_PUSH,
          quotes: options.rateQuotes,
        })
      : null;
  const serverTs = new Date().toISOString();
  const maxAgeDays = options.quota?.openBatchMaxAgeDays ?? DEFAULT_OPEN_BATCH_MAX_AGE_DAYS;
  return {
    rateCheck,
    maxOpenBatches: options.quota?.maxOpenBatchesPerGroup ?? DEFAULT_MAX_OPEN_BATCHES_PER_GROUP,
    maxBatchBytes: options.quota?.maxBatchBytes ?? DEFAULT_MAX_BATCH_BYTES,
    serverTs,
    staleBefore: Date.parse(serverTs) - maxAgeDays * MS_PER_DAY,
  };
}

function bytesOfBatch(plan: PushPlan, batchId: string): number {
  let bytes = plan.batchBytes.get(batchId);
  if (bytes === undefined) {
    bytes = stagedBatchBytes(plan.builder.state.stagedBatches[batchId]);
    plan.batchBytes.set(batchId, bytes);
  }
  return bytes;
}

/** The result for an ID the log or this push holds already, or null for a new ID. */
function repeatResult(plan: PushPlan, e: ClientEvent, hash: Uint8Array): AppendResult | null {
  const prior = plan.known.get(e.id);
  if (prior !== undefined) return fromStored(prior, plan.groupId, hash);
  const twin = plan.planned.get(e.id);
  if (twin === undefined) return null;
  if (!sameBytes(twin.hash, hash)) return failure(e.id, 'id_reuse', 'ID_REUSE', ID_REUSE_REASON);
  return {
    id: e.id,
    status: 'duplicate',
    seq: twin.seq,
    conflict: twin.conflict,
    code: null,
    reason: null,
    event: null,
  };
}

function overBatchBytes(plan: PushPlan, e: ClientEvent): boolean {
  if (!isBatchMemberEvent(e)) return false;
  return bytesOfBatch(plan, e.batch_id) + eventStorageBytes(e.payload) > plan.maxBatchBytes;
}

/** The first of the checks that need no database read that refuses the event, or null. */
function cheapFailure(plan: PushPlan, e: ClientEvent): AppendResult | null {
  if (!isStorable(e)) return unstorable(e.id);
  const state = plan.builder.state;
  const author = plan.options.allowSystemAuthor ?? false;
  const problem = envelopeProblem(state, plan.groupId, e, author);
  if (problem !== null) return problem;
  const lock = plan.memberLocks === null ? null : memberLockProblem(plan.memberLocks, e);
  // Writing as a locked member needs its account: the whole push waits for a sign-in, and
  // nothing is rejected (D52).
  if (lock === 'account') throw new AccountRequiredError();
  if (lock === 'member') return failure(e.id, 'invalid', 'MEMBER_LOCKED', MEMBER_LOCKED_REASON);
  const refuse = (code: PushErrorCode, reason: string) => failure(e.id, 'invalid', code, reason);
  if (plan.missingFiles.has(e.id)) return refuse('ATTACHMENT_MISSING', ATTACHMENT_MISSING_REASON);
  if (attachmentInBatch(e)) return refuse('BATCH_INVALID', ATTACHMENT_IN_BATCH_REASON);
  if (ownerPhotoLimitReached(state, e)) return refuse('ATTACHMENT_LIMIT', ATTACHMENT_LIMIT_REASON);
  if (customCategoryLimitReached(state, e)) return refuse('CATEGORY_LIMIT', CATEGORY_LIMIT_REASON);
  if (opensBatchOverLimit(state, e, plan.maxOpenBatches, plan.staleBefore)) {
    return refuse('BATCH_OPEN_LIMIT', BATCH_OPEN_LIMIT_REASON);
  }
  if (overBatchBytes(plan, e)) return refuse('BATCH_SIZE_LIMIT', BATCH_BYTES_LIMIT_REASON);
  // A repeat would rewrite every entity of the batch again for nothing (Fable review S1). An API
  // rule, not a fold rule: a stored log that holds a repeat still folds.
  if (repeatsRollback(state, e)) return refuse('BATCH_INVALID', BATCH_ROLLED_BACK_REASON);
  return null;
}

/** A provider rate claim the server rate table does not back, or null. */
async function rateFailure(plan: PushPlan, e: ClientEvent): Promise<AppendResult | null> {
  // Once the push has failed it stores nothing, so no rate claim is read any more (M4 review, T5).
  // The event still gets its own verdict from the fold.
  if (plan.rateCheck === null || plan.failed) return null;
  const claim = providerRateClaim(plan.builder.state, e);
  if (claim === null) return null;
  const verdict = await plan.rateCheck.verdict(claim);
  if (verdict === 'ok') return null;
  const reason = verdict === 'RATE_MISMATCH' ? RATE_MISMATCH_REASON : RATE_UNAVAILABLE_REASON;
  return failure(e.id, 'invalid', verdict, reason);
}

/**
 * Checks an import commit before its work is charged: a failure, or null when it may apply.
 * Throws `CommitWorkRefusedError` when the work budget refuses it.
 */
function commitFailure(plan: PushPlan, e: ClientEvent, stored: StoredEvent): AppendResult | null {
  if (stored.type !== 'import.committed') return null;
  // A commit applies every staged event of its batch (M4 review, T1). A refusal of this batch at
  // this head is answered from memory; the cheap checks run before the work is charged.
  const { groupId, group, options } = plan;
  const known = options.refusedCommits?.get(groupId, stored.entity_id, group.headSeq);
  if (known !== undefined && known !== null) {
    return failure(e.id, 'invalid', known.code, known.reason);
  }
  try {
    checkCommitBeforeWork(plan.builder.state, stored);
  } catch (err) {
    if (!(err instanceof ProjectionError)) throw err;
    return projectionFailure(e, err);
  }
  const units = commitWorkUnits(stored.payload.event_count, bytesOfBatch(plan, stored.entity_id));
  const extra = units - commitEventUnits(e);
  if (extra > 0 && options.commitWork !== undefined) {
    const paid = options.commitWork(extra);
    if (!paid.allowed) throw new CommitWorkRefusedError(paid.retryAfterSeconds);
  }
  return null;
}

/**
 * Charges the fold work of an event whose cost follows the state, not its own size, before it
 * applies: an assignment derives its whole receipt (M5 review, U1), and a rollback of a committed
 * batch rewrites every entity of the batch, like its commit wrote them (Fable review S1).
 */
function chargeStateWork(plan: PushPlan, e: ClientEvent): void {
  const { state } = plan.builder;
  const { options } = plan;
  const receiptUnits = receiptWorkUnits(state, e);
  if (receiptUnits > 0 && options.receiptWork !== undefined) {
    const paid = options.receiptWork(receiptUnits);
    if (!paid.allowed) throw new ReceiptWorkRefusedError(paid.retryAfterSeconds);
  }
  const rollbackUnits = rollbackWorkUnits(state, e);
  if (rollbackUnits > 0 && options.commitWork !== undefined) {
    const paid = options.commitWork(rollbackUnits);
    if (!paid.allowed) throw new CommitWorkRefusedError(paid.retryAfterSeconds);
  }
}

/** Applies the event to the working state: null when it applied, else its failure. */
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

/** Records an applied event for insert. */
function recordPlanned(
  plan: PushPlan,
  e: ClientEvent,
  hash: Uint8Array,
  stored: StoredEvent,
  occurrence: { claim: OccurrenceClaim; key: string } | null,
): AppendResult {
  if (isBatchMemberEvent(e)) {
    plan.batchBytes.set(e.batch_id, bytesOfBatch(plan, e.batch_id) + eventStorageBytes(e.payload));
  }
  plan.head = stored.seq;
  if (occurrence !== null) plan.claims.set(occurrence.key, occurrence.claim);
  plan.planned.set(e.id, { hash, seq: stored.seq, conflict: stored.conflict });
  plan.toInsert.push({ event: e, hash, version: stored.entity_version, conflict: stored.conflict });
  return {
    id: e.id,
    status: 'inserted',
    seq: stored.seq,
    conflict: stored.conflict,
    code: null,
    reason: null,
    event: null,
  };
}

/** The recurring run date the event claims, with its key. */
function occurrenceOf(e: ClientEvent): { claim: OccurrenceClaim; key: string } | null {
  const claim = occurrenceClaim(e);
  return claim === null ? null : { claim, key: claimKey(claim.billId, claim.occurrenceDate) };
}

/** Checks one event of the push and, when it passes, applies it and plans its insert. */
async function planEvent(plan: PushPlan, e: ClientEvent): Promise<AppendResult> {
  const hash = hashClientEvent(e);
  const repeat = repeatResult(plan, e, hash);
  if (repeat !== null) return repeat;
  const refused = cheapFailure(plan, e) ?? (await rateFailure(plan, e));
  if (refused !== null) return refused;
  const occurrence = occurrenceOf(e);
  if (occurrence !== null && (plan.taken.has(occurrence.key) || plan.claims.has(occurrence.key))) {
    return failure(e.id, 'invalid', 'INVARIANT_VIOLATION', OCCURRENCE_EXISTS_REASON);
  }
  const stored = stampEvent(plan.builder.state, e, { seq: plan.head + 1, serverTs: plan.serverTs });
  const commitRefused = commitFailure(plan, e, stored);
  if (commitRefused !== null) return commitRefused;
  chargeStateWork(plan, e);
  return applyFailure(plan, e, stored) ?? recordPlanned(plan, e, hash, stored, occurrence);
}

/** Inserts one planned event. Undefined when another transaction stored its ID first. */
async function insertEventRow(
  tx: Transaction,
  groupId: string,
  seq: number,
  { event: e, hash, version, conflict }: PlannedInsert,
): Promise<EventRow | undefined> {
  const [row] = await tx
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
  return row;
}

/**
 * Inserts the planned events after `headSeq`. Throws `EventsRejectedError` with the failed event's
 * verdict, and every other planned event aborted, when an insert fails.
 */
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
  for (const item of toInsert) {
    seq += 1;
    let row: EventRow | undefined;
    try {
      row = await insertEventRow(tx, groupId, seq, item);
    } catch (err) {
      // Backstop for what `isStorable` does not know: a data exception of the database is the
      // fault of this event, not of the server. Report that event; the rest are not stored.
      if (!isInputDataError(err)) throw err;
      return reject(unstorable(item.event.id));
    }
    // Another group's transaction stored this ID after the lookup above (I03).
    if (row === undefined) {
      return reject(failure(item.event.id, 'id_reuse', 'ID_REUSE', ID_REUSE_REASON));
    }
    rows.set(row.id, row);
  }
  return rows;
}

/** Moves the group head after new events, updates the worker tables, and tells open streams. */
async function advanceHead(
  tx: Transaction,
  plan: PushPlan,
  before: ProjectionState,
  after: ProjectionState,
  newBytes: number,
): Promise<void> {
  const { groupId, group, head } = plan;
  // Worker tables (D18): the run dates of posted bills, then the bills this push changed.
  await recordOccurrences(tx, groupId, [...plan.claims.values()]);
  await syncRecurringBills(tx, groupId, before, after);
  // Only member events count as activity for the inactive group rule (O3): recurring posts
  // by the worker must not keep an abandoned group alive. Activity also ends a warning.
  const memberActivity = plan.toInsert.some((i) => i.event.author_kind === 'member');
  await tx
    .update(groups)
    .set({
      headSeq: head,
      storageBytes: group.storageBytes + newBytes,
      ...(memberActivity ? { lastActivityAt: sql`now()`, retentionWarnedAt: null } : {}),
    })
    .where(eq(groups.id, groupId));
  // Open streams hear of the new head after the commit (D08). Worker posts come here too.
  await notifyGroupHead(tx, groupId, head);
}

/**
 * Appends client events inside an open transaction (D06, D07, I02, I03). Locks the group row,
 * loads the projected state through `options.loader`, and applies each new event with the core
 * reducer before its insert, so validation and write see the same log. Assigns gapless `seq`,
 * and `entity_version` and `conflict` from core `stampEvent`. A stored event ID with the same
 * content is `duplicate` with its stored seq. If any event is `id_reuse` or `invalid`, throws
 * `EventsRejectedError` after it has checked every event; the caller's transaction rolls back.
 */
export async function appendInTransaction(
  tx: Transaction,
  groupId: string,
  clientEvents: readonly ClientEvent[],
  options: AppendOptions,
): Promise<AppendOutcome> {
  if (clientEvents.length > MAX_PUSH_EVENTS) throw new PushTooLargeError();
  if (options.quota !== undefined) {
    checkBatchBytes(
      options.quota,
      clientEvents.map((e) => e.payload),
    );
  }
  const group = await lockForAppend(tx, groupId, options.caller);
  // Linked members are locked (D52). Read under the row lock, so a link or an unlink that
  // commits meanwhile is seen. The worker writes as "system" and is not checked.
  const memberLocks =
    options.caller.kind === 'client'
      ? await readMemberLocks(tx, groupId, options.caller.accountSessionHash ?? null)
      : null;
  const known = await storedById(tx, clientEvents);
  const fresh = clientEvents.filter((e) => !known.has(e.id));
  const taken = await takenOccurrences(
    tx,
    groupId,
    fresh.flatMap((e) => occurrenceClaim(e) ?? []),
  );
  // Read under the group row lock.
  const missingFiles = await missingAttachmentEvents(tx, groupId, fresh);
  const settings = pushSettings(tx, options);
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
    ...settings,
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

/**
 * Appends a push to a group's log in one transaction (D06, D07). See `appendInTransaction`.
 * Returns `accepted: false` with a result for every event when any event fails; then nothing new
 * is stored. After a commit, offers the new state to the loader cache.
 */
export async function appendEvents(
  db: Database,
  groupId: string,
  clientEvents: readonly ClientEvent[],
  options: AppendOptions,
): Promise<PushOutcome> {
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

/** Device row written with a new group (data model `devices`). Dates only (06 Privacy). */
interface CreateGroupDevice {
  deviceId: string;
  memberId: string;
  /** Local calendar date in the group time zone, `YYYY-MM-DD` (D28). */
  date: string;
}

/**
 * Input of `createGroupWithEvents`: the token hash, the client's `group.created` event, optional follow-up
 * events for the same group (such as the creator's `member.added`), and an optional device row.
 */
export interface CreateGroupInput {
  tokenHash: Uint8Array;
  event: ClientEvent;
  followUp?: readonly ClientEvent[];
  device?: CreateGroupDevice;
  /** Marks the group as the public demo group (D36). Only the demo reset sets it. */
  demo?: boolean;
}

/**
 * Thrown when the group ID or token hash of a new group is in use, by a live group or by the
 * tombstone of a deleted one.
 */
export class GroupExistsError extends Error {
  constructor() {
    super('Group already exists');
    this.name = 'GroupExistsError';
  }
}

/**
 * Creates the group row from a `group.created` event, appends that event as seq 1 and the
 * follow-up events as seq 2 to n through `appendInTransaction` (same validation as a push), and
 * writes the device row, all in one transaction. The group ID is the event's `group_id`.
 * Throws `GroupExistsError` or `EventsRejectedError`; then nothing is stored.
 */
export async function createGroupWithEvents(
  db: Database,
  input: CreateGroupInput,
  options: CreateGroupOptions,
): Promise<AppendResult[]> {
  const out = await db.transaction((tx) => createGroupInTransaction(tx, input, options));
  rememberCreated(input, out, options);
  return out.results;
}

/**
 * After the transaction of `createGroupInTransaction` committed: offers the new state to the
 * loader cache and adds the group to the cached instance totals.
 */
export function rememberCreated(
  input: CreateGroupInput,
  out: AppendOutcome,
  options: CreateGroupOptions,
): void {
  options.loader.remember(input.event.group_id, out.loaded);
  options.instance?.recordCommitted({ groups: 1, bytes: out.newBytes });
}

/**
 * The work of `createGroupWithEvents` inside a transaction that the caller holds, for a caller
 * that must do more in the same transaction (the demo reset, D36). The caller calls
 * `rememberCreated` after the commit. Throws like `createGroupWithEvents`; the caller's
 * transaction then rolls back.
 */
export async function createGroupInTransaction(
  tx: Transaction,
  input: CreateGroupInput,
  options: CreateGroupOptions,
): Promise<AppendOutcome> {
  const { event, tokenHash, followUp = [], device } = input;
  if (event.type !== 'group.created')
    throw new TypeError('createGroupWithEvents needs a group.created event');
  // The group row copies fields of the first event, so check storability before any insert.
  const all = [event, ...followUp];
  if (!all.every(isStorable)) {
    throw new EventsRejectedError(
      all.map((e) =>
        isStorable(e) ? failure(e.id, 'aborted', 'ABORTED', ABORTED_REASON) : unstorable(e.id),
      ),
      0,
    );
  }
  // The ID and the last token of a deleted group are never used again (D27): a late device of
  // that group must get 410, never a new group. The create gets the 409 of an ID in use, so it
  // does not tell that the group was deleted (M4 security review, T6, T10).
  if ((await isDeletedGroupId(tx, event.group_id)) || (await isDeletedGroupToken(tx, tokenHash))) {
    throw new GroupExistsError();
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
  if (created.length === 0) throw new GroupExistsError();
  // The group row was made with this token hash just now and has no PIN yet.
  const appended = await appendInTransaction(tx, event.group_id, [event, ...followUp], {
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

/**
 * Checks a retried create whose first response was lost. Returns the results of the first create
 * when the group exists with the same token hash (constant-time compare) and its log starts
 * with exactly the request events, in order, with the same content. Returns null otherwise.
 */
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
  const rows = await db
    .select()
    .from(events)
    .where(
      and(
        eq(events.groupId, groupId),
        inArray(
          events.id,
          clientEvents.map((e) => e.id),
        ),
      ),
    );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const results: AppendResult[] = [];
  for (const [i, e] of clientEvents.entries()) {
    const row = byId.get(e.id);
    if (row === undefined || row.seq !== i + 1) return null;
    if (!sameBytes(row.payloadHash, hashClientEvent(e))) return null;
    results.push({
      id: row.id,
      status: 'inserted',
      seq: row.seq,
      conflict: row.conflict,
      code: null,
      reason: null,
      event: row,
    });
  }
  return results;
}

/**
 * Reads one page of a group's log in seq order, after the cursor `afterSeq` (0 for the start).
 * `limit` is clamped to 1 to `MAX_READ_LIMIT`. The head is read first and the page stops at it,
 * so `hasMore` is exact for that head: events at or below a committed head are all visible.
 * `next` is the last seq of the page, or `afterSeq` when the page is empty.
 */
export async function readEvents(
  db: Database,
  groupId: string,
  afterSeq: number,
  limit: number,
): Promise<ReadEventsPage> {
  const size = Math.min(Math.max(Math.trunc(limit), 1), MAX_READ_LIMIT);
  const [group] = await db
    .select({ headSeq: groups.headSeq })
    .from(groups)
    .where(eq(groups.id, groupId))
    .limit(1);
  if (group === undefined) throw new GroupNotFoundError();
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
