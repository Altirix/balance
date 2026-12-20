import { joinDateFixes, type ImportPlan } from '@balance/core';
import type { ClientEvent } from '@balance/schema';
import { ApiError, createGroup as createGroupCall, type CreateGroupResult } from '../../api/client';
import { getDb, type BalanceDb, type OutboxRow } from '../../db/store';
import { inBackground } from '../../app/background';
import { loadOutbox, loadState, saveGroup, toStoredEvent } from '../../group/local';
import { EventRejectedError, saveMember } from '../../group/queue';
import { appendToOutbox, countWaiting, refreshPendingCount } from '../../sync/outbox';
import { SyncEngine, type RunResult as RoundResult } from '../../sync/engine';
import { RATE_UNAVAILABLE_CODE } from '../../sync/constants';
import {
  checkImportCapacity,
  clearJob,
  countedPlanBytes,
  saveJob,
  type ImportCapacity,
  type ImportJob,
} from './job';

/** Sync rounds before a stall; wait while another engine holds the lock; progress interval. */
const MAX_ROUNDS = 600;
export const BUSY_WAIT_MS = 500;
const PROGRESS_MS = 400;

/** The import could not finish; at stage `send` the group exists. `code`: the server's refusal. */
export class ImportError extends Error {
  constructor(
    readonly stage: 'create' | 'send',
    readonly code: string | null = null,
  ) {
    super(`Import failed at stage ${stage}`);
    this.name = 'ImportError';
  }
}

/** Calls that sending a batch makes. Production values are the defaults; tests pass fakes. */
export interface SendDeps {
  readonly db?: BalanceDb;
  /** Default: a sync engine with no stream and no pill. */
  readonly syncRound?: (groupId: string, db: BalanceDb) => Promise<RoundResult>;
  readonly wait?: (ms: number) => Promise<void>;
}

/** The same with the create request of a restore into a new group. */
interface NewGroupDeps extends SendDeps {
  readonly createGroup?: (
    token: string,
    events: readonly ClientEvent[],
  ) => Promise<CreateGroupResult>;
}

export async function defaultSyncRound(groupId: string, db: BalanceDb): Promise<RoundResult> {
  const engine = new SyncEngine({ groupId, db, reportStatus: false, stream: null, target: null });
  try {
    return await engine.syncNow('manual');
  } finally {
    engine.stop();
  }
}

export function sendDeps(deps: SendDeps) {
  return {
    db: deps.db ?? getDb(),
    syncRound: deps.syncRound ?? defaultSyncRound,
    wait: deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))),
  };
}

export type Progress = (sent: number, total: number) => void;

/** Outbox rows refused for good, still waiting, and a refusal code (`RATE_UNAVAILABLE` first). */
interface OutboxTally {
  readonly refused: number;
  readonly waiting: number;
  readonly code: string | null;
}

/**
 * The one batch-send loop of the restores and the import: sync rounds until no outbox row of the
 * group waits, with `onProgress(sent, total)` on a timer. Every row goes out in order, but only
 * rows in `scope` count. Throws `ImportError('send')` when a round fails or the engine stalls.
 */
export async function syncOutbox(
  groupId: string,
  progress: { readonly total: number; readonly onProgress: Progress },
  deps: ReturnType<typeof sendDeps>,
  scope: (row: OutboxRow) => boolean = () => true,
): Promise<OutboxTally> {
  const { db, syncRound, wait } = deps;
  const tally = async (): Promise<OutboxTally> => {
    const rows = (await loadOutbox(groupId, db)).filter(scope);
    const codes = rows.filter((r) => r.state === 'rejected').map((r) => r.error_code ?? null);
    return {
      refused: codes.length,
      waiting: rows.filter((r) => r.state !== 'rejected' && r.state !== 'confirmed').length,
      code: codes.includes(RATE_UNAVAILABLE_CODE) ? RATE_UNAVAILABLE_CODE : (codes[0] ?? null),
    };
  };
  const { total, onProgress } = progress;
  const report = async () => onProgress(Math.max(0, total - (await tally()).waiting), total);
  const timer = setInterval(() => inBackground(report()), PROGRESS_MS);
  try {
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      if ((await countWaiting(groupId, db)) === 0) break;
      const result = await syncRound(groupId, db);
      if (result === 'busy') await wait(BUSY_WAIT_MS);
      else if (result !== 'done') throw new ImportError('send');
    }
  } finally {
    clearInterval(timer);
  }
  const end = await tally();
  await refreshPendingCount(db);
  onProgress(Math.max(0, total - end.waiting - end.refused), total);
  return end;
}

/**
 * Makes the new group of a restore (`POST /v1/groups` with the create events and a token made
 * here), saves it, and replays every other event through the outbox, so the server judges each.
 * Throws `ImportError`. After stage `send` the same plan and token continue: same event IDs.
 */
export async function restoreNewGroup(
  plan: {
    readonly groupId: string;
    readonly create: readonly ClientEvent[];
    readonly replay: readonly ClientEvent[];
  },
  token: string,
  onProgress: Progress = () => {},
  deps: NewGroupDeps = {},
): Promise<OutboxTally & { readonly groupId: string }> {
  const send = sendDeps(deps);
  const createGroup = deps.createGroup ?? createGroupCall;
  let created: CreateGroupResult;
  try {
    created = await createGroup(token, plan.create);
  } catch (err) {
    throw new ImportError('create', err instanceof ApiError ? err.code : null);
  }
  const stored = plan.create.map((event, index) =>
    toStoredEvent(
      event,
      created.seqById.get(event.id) ?? index + 1,
      created.serverById.get(event.id),
    ),
  );
  const first = stored[0];
  const group = first?.type === 'group.created' ? first.payload : null;
  await saveGroup(
    {
      groupId: plan.groupId,
      token,
      name: group?.name ?? '',
      baseCurrency: group?.base_currency ?? '',
      events: stored,
      cursorSeq: Math.max(...stored.map((e) => e.seq)),
      selectedMemberId: null,
    },
    send.db,
  );
  await appendToOutbox(send.db, plan.groupId, plan.replay);
  await refreshPendingCount(send.db);
  const total = plan.replay.length;
  const tally = await syncOutbox(plan.groupId, { total, onProgress }, send);
  return { groupId: plan.groupId, ...tally };
}

/**
 * Sends a `planReplace` restore through the outbox in order; a retry with the same plan queues
 * only what the outbox does not hold yet. Throws `ImportError('send')` when a round fails.
 */
export async function replaceGroup(
  plan: {
    readonly groupId: string;
    readonly before: readonly ClientEvent[];
    readonly batch: readonly ClientEvent[];
    readonly after: readonly ClientEvent[];
  },
  onProgress: Progress = () => {},
  deps: SendDeps = {},
): Promise<OutboxTally> {
  const send = sendDeps(deps);
  const events = [...plan.before, ...plan.batch, ...plan.after];
  const held = await send.db.outbox.bulkGet(events.map((e): string => e.id));
  await appendToOutbox(
    send.db,
    plan.groupId,
    events.filter((_, i) => held[i] === undefined),
  );
  await refreshPendingCount(send.db);
  const ids = new Set<string>(events.map((e) => e.id));
  return syncOutbox(plan.groupId, { total: events.length, onProgress }, send, (row) =>
    ids.has(row.id),
  );
}

/** Reason code of a run stopped before it began, because the group has no room. */
export const NO_ROOM_CODE = 'IMPORT_NO_ROOM';

/**
 * `done`: the server accepted `import.committed`. `refused`: it refused an event for good, and the
 * commit was never sent. `stalled`: no connection, a server error or a stall; run it again.
 */
export type RunOutcome = 'done' | 'refused' | 'stalled';

/** Result of one run: counts of the batch's events, the commit included. */
export interface RunResult {
  readonly outcome: RunOutcome;
  /** Events the server accepted so far. */
  readonly sent: number;
  readonly total: number;
  readonly refused: number;
  /** The server's reason for the first refused event. */
  readonly code: string | null;
  readonly job: ImportJob;
  /** Set when the import cannot fit in the group, so nothing was sent. */
  readonly noRoom: ImportCapacity | null;
}

export class NotReadyError extends Error {
  constructor() {
    super('The import plan is not ready');
    this.name = 'NotReadyError';
  }
}

/** `missing`: the event left the outbox without reaching the log, so the batch is broken. */
type Place = 'confirmed' | 'refused' | 'waiting' | 'missing';

/** Where each event of a batch is, from the outbox and the confirmed log. */
async function inspect(db: BalanceDb, job: ImportJob) {
  const outbox = (await loadOutbox(job.groupId, db)).filter(
    (row) => row.event.batch_id === job.batchId,
  );
  const rows = new Map(outbox.map((row) => [row.id, row]));
  const ids = [...job.eventIds, job.commit.id];
  const logged = await db.events.bulkGet(ids);
  const places = ids.map((id, index): Place => {
    const row = rows.get(id);
    if (logged[index] !== undefined || row?.state === 'confirmed') return 'confirmed';
    if (row === undefined) return 'missing';
    return row.state === 'rejected' ? 'refused' : 'waiting';
  });
  const commit = places.pop() ?? 'missing';
  const count = (...wanted: Place[]) => places.filter((place) => wanted.includes(place)).length;
  const codes = outbox
    .filter((row) => row.state === 'rejected')
    .map((row) => row.error_code ?? row.error ?? null);
  return {
    confirmed: count('confirmed'),
    refused: count('refused', 'missing'),
    waiting: count('waiting'),
    commit,
    code: codes.find((code) => code !== null) ?? null,
  };
}

/**
 * Starts an import: keeps the job, queues the batch except the commit, and continues. Stops with
 * `noRoom` before anything is saved when it cannot fit in the group (it would stop with 413).
 */
export async function startImport(
  plan: ImportPlan,
  onProgress: Progress = () => {},
  deps: SendDeps = {},
): Promise<RunResult> {
  const { db } = sendDeps(deps);
  const commit = plan.events.at(-1);
  if (!plan.ready || commit?.type !== 'import.committed') throw new NotReadyError();
  const body = plan.events.slice(0, -1);
  const job: ImportJob = {
    groupId: commit.group_id,
    batchId: plan.batchId,
    eventIds: body.map((e) => e.id),
    commit,
    expenses: plan.counts.expenses,
    settlements: plan.counts.settlements,
    members: plan.counts.membersCreated,
  };
  const total = plan.events.length;
  const capacity = await checkImportCapacity(job.groupId, total, db, countedPlanBytes(plan));
  if (!capacity.fits) {
    return {
      outcome: 'refused',
      sent: 0,
      total,
      refused: 0,
      code: NO_ROOM_CODE,
      job,
      noRoom: capacity,
    };
  }
  await saveJob(job, db);
  await appendToOutbox(db, job.groupId, body);
  await refreshPendingCount(db);
  return continueImport(job, onProgress, deps);
}

/**
 * Sends what is left of a started import, then the commit event; it can run again after a failure
 * or a reload, as every event keeps its ID. A refusal stops before the commit, so the projection
 * ignores the batch. `done` only when the commit is in the log or confirmed in the outbox.
 */
export async function continueImport(
  job: ImportJob,
  onProgress: Progress = () => {},
  deps: SendDeps = {},
): Promise<RunResult> {
  const send = sendDeps(deps);
  const { db } = send;
  const total = job.eventIds.length + 1;
  const finish = async (outcome: RunOutcome): Promise<RunResult> => {
    const seen = await inspect(db, job);
    const sent = seen.confirmed + (seen.commit === 'confirmed' ? 1 : 0);
    const refused = seen.refused + (seen.commit === 'refused' ? 1 : 0);
    onProgress(sent, total);
    return { outcome, sent, total, refused, code: seen.code, job, noRoom: null };
  };
  /** False when a round failed or the engine stalled. */
  const pump = async (): Promise<boolean> => {
    try {
      await syncOutbox(job.groupId, { total, onProgress }, send, (row) => {
        return row.event.batch_id === job.batchId;
      });
      return true;
    } catch (error) {
      if (error instanceof ImportError) return false;
      throw error;
    }
  };

  let seen = await inspect(db, job);
  if (seen.waiting > 0) {
    const ran = await pump();
    seen = await inspect(db, job);
    if (!ran && seen.waiting > 0) return finish('stalled');
  }
  if (seen.refused > 0) return finish('refused');
  if (seen.waiting > 0) return finish('stalled');

  if (seen.commit === 'missing') {
    await appendToOutbox(db, job.groupId, [job.commit]);
    await refreshPendingCount(db);
  }
  if (seen.commit !== 'confirmed') {
    await pump();
    seen = await inspect(db, job);
    if (seen.commit === 'refused') return finish('refused');
    if (seen.commit !== 'confirmed') return finish('stalled');
  }
  await backdateMembers(job, db);
  await clearJob(job.groupId, db);
  return finish('done');
}

/**
 * After the commit, mapped members that imported rows name before their join date get it moved
 * back, so their history does not show them inactive. A batch only creates entities (D30), so
 * these are ordinary `member.period_changed` events. Failures leave the import standing.
 */
async function backdateMembers(job: ImportJob, db: BalanceDb): Promise<void> {
  const memberId = job.commit.author_member_id;
  if (memberId === null) return;
  const state = await loadState(job.groupId, db);
  for (const fix of joinDateFixes(state, job.batchId)) {
    const member = state.members[fix.memberId];
    if (member === undefined) continue;
    const change = { type: 'member.period_changed' as const, payload: { periods: fix.periods } };
    await saveMember({ groupId: job.groupId, memberId }, member, change, db).catch(
      (error: unknown) => {
        if (!(error instanceof EventRejectedError)) reportError(error);
      },
    );
  }
}
