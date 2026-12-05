import { applyPending, computeBalances, project, type ProjectionState } from '@balance/core';
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  type ClientEvent,
  type ExportEvent,
  type ExportFile,
  type StoredEvent,
} from '@balance/schema';
import { keepCommittedBatches } from './batches';

/** What the export needs: the confirmed log and the events that wait in the outbox. */
export interface ExportInput {
  /** Confirmed events of the group in seq order. */
  readonly confirmed: readonly StoredEvent[];
  /** Waiting outbox events in local order. A rejected event is not passed in. */
  readonly pending: readonly ClientEvent[];
  readonly now: Date;
}

/** The export file and facts the screen shows. */
export interface ExportResult {
  readonly file: ExportFile;
  /** State the balances in the file come from: confirmed log plus the pending events that apply. */
  readonly state: ProjectionState;
  /** Waiting events that are in the file. */
  readonly pendingIncluded: number;
}

/**
 * Keeps only the fields of the export format. This is an allow list: a token, PIN, grant, device
 * ID, or any other field of an event or a row never reaches the file by accident.
 */
export function toExportEvent(event: StoredEvent | ClientEvent): ExportEvent {
  return {
    id: event.id,
    entity_id: event.entity_id,
    base_version: event.base_version,
    author_kind: event.author_kind,
    author_member_id: event.author_member_id,
    batch_id: event.batch_id,
    client_ts: event.client_ts,
    schema_version: event.schema_version,
    type: event.type,
    entity_type: event.entity_type,
    payload: event.payload,
  } as ExportEvent;
}

/**
 * Builds the JSON export (F13-A3, M4-06): group metadata, the balances as a check value, and the
 * full event log, oldest first. Waiting events that apply on the confirmed log come after it, so
 * the file matches the balances on screen. Photos are metadata only (`attachments.mode`).
 * Throws when the log has no `group.created`.
 */
export function buildExportFile(input: ExportInput): ExportFile {
  return buildExportResult(input).file;
}

/** Same as `buildExportFile`, with the state and the count of waiting events that were added. */
export function buildExportResult(input: ExportInput): ExportResult {
  const first = input.confirmed[0] ?? input.pending[0];
  if (first === undefined) throw new Error('The group has no events');
  const groupId = first.group_id;
  const confirmedState = project(input.confirmed, groupId);
  const view = applyPending(confirmedState, input.pending);
  const state = view.state;
  const group = state.group;
  if (group === null) throw new Error('The log has no group.created');

  const applied = new Set(view.applied);
  const included = input.pending.filter((e) => applied.has(e.id));
  // A batch with no `import.committed` is hidden on every device, so it is not exported.
  const events = keepCommittedBatches([...input.confirmed, ...included]).map(toExportEvent);
  const attachments = events.filter((e) => e.type === 'attachment.added').length;
  const balances = [...computeBalances(state)].map(([member_id, amount]) => ({
    member_id,
    amount,
  })) as ExportFile['balances'];

  const file: ExportFile = {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exported_at: input.now.toISOString(),
    group: {
      id: group.id,
      name: group.data.name,
      base_currency: group.data.base_currency,
      time_zone: group.data.time_zone,
    },
    attachments: { mode: 'metadata', count: attachments },
    balances,
    events,
  } as ExportFile;
  return { file, state, pendingIncluded: included.length };
}
