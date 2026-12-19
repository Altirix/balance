import { applyPending, computeBalances, project, type ProjectionState } from '@balance/core';
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  type ClientEvent,
  type ExportEvent,
  type ExportFile,
  type StoredEvent,
} from '@balance/schema';
import { getDb, type BalanceDb } from '../../db/schema';
import { isRecord } from '../../db/record';
import { loadEvents, loadOutbox } from '../../group/local';

/** Spaces of indent in the JSON file. Two keeps the file readable and small. */
const JSON_INDENT = 2;

/**
 * The fields of the export format, in file order. An allow list: a token, PIN, grant, device ID,
 * or any other field of an event never reaches the file by accident.
 */
const EXPORT_EVENT_FIELDS = [
  'id',
  'entity_id',
  'base_version',
  'author_kind',
  'author_member_id',
  'batch_id',
  'client_ts',
  'schema_version',
  'type',
  'entity_type',
  'payload',
] as const satisfies readonly (keyof ExportEvent)[];

export function toExportEvent(event: StoredEvent | ClientEvent): ExportEvent {
  return Object.fromEntries(EXPORT_EVENT_FIELDS.map((key) => [key, event[key]])) as ExportEvent;
}

interface BatchFields {
  readonly type: string;
  readonly entity_id: string;
  readonly batch_id: string | null;
  readonly payload: unknown;
}

/**
 * Leaves out every event of an import batch that has no `import.committed`: its events, and a
 * `batch.rolled_back` whose target never committed (an abandoned import). The projection ignores
 * them, so balances do not change, and a restore must not replay them (03 Data model 5b).
 */
export function keepCommittedBatches<T extends BatchFields>(events: readonly T[]): T[] {
  const committed = new Set(
    events.filter((e) => e.type === 'import.committed').map((e) => e.entity_id),
  );
  return events.filter((event) => {
    if (event.type !== 'batch.rolled_back') {
      return event.batch_id === null || committed.has(event.batch_id);
    }
    const target = isRecord(event.payload) ? event.payload['target_batch_id'] : undefined;
    return typeof target !== 'string' || committed.has(target);
  });
}

/** The confirmed log in seq order, and the outbox events that wait (not the rejected ones). */
export interface ExportInput {
  readonly confirmed: readonly StoredEvent[];
  readonly pending: readonly ClientEvent[];
  readonly now: Date;
  /** `files` for the JSON of a backup zip, which holds the photo files too. Default `metadata`. */
  readonly attachmentsMode?: ExportFile['attachments']['mode'];
}

/** Reads what the JSON export needs from this device. */
export async function loadExportInput(
  groupId: string,
  now: Date = new Date(),
  db: BalanceDb = getDb(),
): Promise<ExportInput> {
  const [confirmed, outbox] = await Promise.all([loadEvents(groupId, db), loadOutbox(groupId, db)]);
  return {
    confirmed,
    pending: outbox.filter((row) => row.state !== 'rejected').map((row) => row.event),
    now,
  };
}

/**
 * The JSON export (F13-A3): group metadata, the balances as a check value, and the event log,
 * oldest first. Waiting events that apply come after the confirmed log, so the file matches the
 * balances on screen. Photos are metadata only: a backup zip adds their files. Also returns the state of those balances and the
 * count of waiting events in the file. Throws when the log has no `group.created`.
 */
export function buildExportResult(input: ExportInput): {
  readonly file: ExportFile;
  readonly state: ProjectionState;
  readonly pendingIncluded: number;
} {
  const first = input.confirmed[0] ?? input.pending[0];
  if (first === undefined) throw new Error('The group has no events');
  const view = applyPending(project(input.confirmed, first.group_id), input.pending);
  const { state } = view;
  const group = state.group;
  if (group === null) throw new Error('The log has no group.created');

  const applied = new Set(view.applied);
  const included = input.pending.filter((e) => applied.has(e.id));
  const events = keepCommittedBatches([...input.confirmed, ...included]).map(toExportEvent);
  const file = {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exported_at: input.now.toISOString(),
    group: {
      id: group.id,
      name: group.data.name,
      base_currency: group.data.base_currency,
      time_zone: group.data.time_zone,
    },
    attachments: {
      mode: input.attachmentsMode ?? 'metadata',
      count: events.filter((e) => e.type === 'attachment.added').length,
    },
    balances: [...computeBalances(state)].map(([member_id, amount]) => ({ member_id, amount })),
    events,
  } as ExportFile;
  return { file, state, pendingIncluded: included.length };
}

export function buildExportFile(input: ExportInput): ExportFile {
  return buildExportResult(input).file;
}

/** The text of the JSON export of a group on this device. */
export async function exportJsonText(groupId: string): Promise<string> {
  return JSON.stringify(buildExportFile(await loadExportInput(groupId)), null, JSON_INDENT);
}
