import {
  applyPending,
  computeBalances,
  countedState,
  emptyState,
  everyExpense,
  type ProjectionState,
  isRecord,
} from '@balance/core';
import { todayOf } from '../../group/events';
import {
  DeviceId,
  ExportFile,
  ExportHeader,
  EXPORT_VERSION,
  MAX_EXPORT_EVENTS,
  type AttachmentAddedPayload,
  type ClientEvent,
  type ExportEvent,
} from '@balance/schema';
import { memberTones } from '../../group/local';
import { livePhotoRecords } from '../export/backup';
import { keepCommittedBatches } from '../export/json';

/** Why a file was refused; the screen says each in a sentence. */
export type ImportErrorCode =
  | 'too-large'
  | 'not-json'
  | 'not-zip'
  | 'not-export'
  | 'newer-version'
  | 'too-many-events'
  | 'invalid'
  | 'replay'
  | 'balances'
  | 'creator'
  | 'author';

/** A file that cannot be imported; `limit` is the number for the message. */
export interface ImportRefusal {
  readonly ok: false;
  readonly code: ImportErrorCode;
  readonly limit?: number;
}

/**
 * A photo the group still shows at the end of the log, with the file's IDs: the attachment ID
 * (its file name in a zip), its last `attachment.added` (so a mapped ID is fixed for a retry),
 * and that event's author, or the creator when it was the worker or an archived member.
 */
export interface LivePhoto {
  readonly id: string;
  readonly eventId: string;
  readonly authorMemberId: string;
  readonly payload: AttachmentAddedPayload;
}

/** A file that passed every check. IDs are still the ones of the file. */
export interface PreparedImport {
  readonly ok: true;
  readonly file: ExportFile;
  /** `group.created` and the creator's `member.added`: the events of the create request. */
  readonly create: readonly [ClientEvent, ClientEvent];
  /** All other events in log order, without photo events. */
  readonly replay: readonly ClientEvent[];
  readonly photos: readonly LivePhoto[];
  /** The group as the file leaves it: the dry run of the log, without photos. */
  readonly state: ProjectionState;
  readonly preview: ReturnType<typeof buildPreview>;
}

const refuse = (code: ImportErrorCode, limit?: number): ImportRefusal =>
  limit === undefined ? { ok: false, code } : { ok: false, code, limit };

/** Parses the text of a file `checkBackupFile` sized, and checks everything before any write. */
export function prepareImport(text: string, deviceId: string): PreparedImport | ImportRefusal {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return refuse('not-json');
  }
  const header = ExportHeader.safeParse(json);
  if (!header.success) return refuse('not-export');
  if (header.data.version > EXPORT_VERSION) return refuse('newer-version');
  const events = isRecord(json) ? json['events'] : undefined;
  if (Array.isArray(events) && events.length > MAX_EXPORT_EVENTS) {
    return refuse('too-many-events', MAX_EXPORT_EVENTS);
  }
  const parsed = ExportFile.safeParse(json);
  return parsed.success ? prepareFile(parsed.data, deviceId) : refuse('invalid');
}

/** The log starts with this group's `group.created`, and no event ID is used twice. */
function logShapeOk(log: readonly ExportEvent[], file: ExportFile): boolean {
  const first = log[0];
  return (
    first?.type === 'group.created' &&
    String(first.entity_id) === String(file.group.id) &&
    first.payload.base_currency === file.group.base_currency &&
    new Set(log.map((e) => e.id)).size === log.length
  );
}

/** Events of each batch other than its commit or rollback. Photo events leave a batch smaller. */
function batchSizesOf(kept: readonly ExportEvent[]): Map<string, number> {
  const sizes = new Map<string, number>();
  for (const e of kept) {
    if (e.batch_id !== null && e.type !== 'import.committed' && e.type !== 'batch.rolled_back') {
      sizes.set(e.batch_id, (sizes.get(e.batch_id) ?? 0) + 1);
    }
  }
  return sizes;
}

const placedLine = (line: Record<string, unknown>) => 'position' in line || 'positions' in line;

/** The event without receipt pictures and line positions (display data only, 02 section 9.6). */
function withoutReceiptPictures(e: ExportEvent): ExportEvent {
  const fields: unknown = e.payload;
  const split = isRecord(fields) ? fields['split'] : undefined;
  if (!isRecord(split) || split['method'] !== 'item' || !isRecord(split['inputs'])) return e;
  const { receipt_pictures: pictures, items, ...rest } = split['inputs'];
  const placed = Array.isArray(items) && items.some((i) => isRecord(i) && placedLine(i));
  if (pictures === undefined && !placed) return e;
  const bare = Array.isArray(items)
    ? items.map((item: unknown) => {
        if (!isRecord(item)) return item;
        const { position, positions, ...line } = item;
        void position;
        void positions;
        return line;
      })
    : items;
  return {
    ...e,
    payload: { ...e.payload, split: { ...split, inputs: { ...rest, items: bare } } },
  } as ExportEvent;
}

/** Why the server would refuse an event: an author not yet a member (unless adding themself), an empty batch. */
function replayProblem(client: ClientEvent, members: ReadonlySet<string>): ImportErrorCode | null {
  const author = client.author_member_id;
  const addsSelf = client.type === 'member.added' && String(author) === String(client.entity_id);
  if (author !== null && !members.has(author) && !addsSelf) return 'author';
  if (client.type === 'import.committed' && client.payload.event_count < 1) return 'replay';
  return null;
}

/** The two events of the create request, authored by the creator, then the rest in log order. */
function splitEvents(
  kept: readonly ExportEvent[],
  createEvents: readonly [ExportEvent, ExportEvent],
  creatorId: NonNullable<ClientEvent['author_member_id']>,
  toClient: (e: ExportEvent) => ClientEvent,
): { create: [ClientEvent, ClientEvent]; replay: ClientEvent[] } | ImportRefusal {
  const members = new Set<string>();
  const replay: ClientEvent[] = [];
  for (const e of kept) {
    if (createEvents.includes(e)) {
      if (e.type === 'member.added') members.add(e.entity_id);
      continue;
    }
    const client = toClient(e);
    const problem = replayProblem(client, members);
    if (problem !== null) return refuse(problem);
    if (client.type === 'member.added') members.add(client.entity_id);
    replay.push(client);
  }
  const byCreator = (e: ExportEvent): ClientEvent => ({
    ...toClient(e),
    author_kind: 'member' as const,
    author_member_id: creatorId,
  });
  return { create: [byCreator(createEvents[0]), byCreator(createEvents[1])], replay };
}

/** Checks a parsed file against the rules of the log and the balances it states. */
export function prepareFile(file: ExportFile, deviceId: string): PreparedImport | ImportRefusal {
  // An older file can hold the events of a batch that never committed. They are left out.
  const log = keepCommittedBatches(file.events);
  const first = log[0];
  if (first === undefined || !logShapeOk(log, file)) return refuse('invalid');
  const creatorId = first.author_member_id;
  const creatorAdded = log.find(
    (e) => e.type === 'member.added' && String(e.entity_id) === String(creatorId),
  );
  if (creatorId === null || creatorAdded === undefined) return refuse('creator');
  // Made on this device, so always good; a bad one would be refused by the server.
  const device = DeviceId.safeParse(deviceId);
  if (!device.success) return refuse('invalid');

  // Photo files are not in the file, so the server would refuse the photo events.
  const kept = log.filter((e) => e.entity_type !== 'attachment');
  const batchSize = batchSizesOf(kept);
  const toClient = (e: ExportEvent): ClientEvent => {
    const author =
      e.author_kind === 'system'
        ? { author_kind: 'member' as const, author_member_id: creatorId }
        : {};
    const client = {
      ...withoutReceiptPictures(e),
      group_id: file.group.id,
      device_id: device.data,
      ...author,
    };
    if (client.type !== 'import.committed') return client;
    const eventCount = batchSize.get(client.entity_id) ?? 0;
    return { ...client, payload: { ...client.payload, event_count: eventCount } };
  };
  const split = splitEvents(kept, [first, creatorAdded], creatorId, toClient);
  if ('ok' in split) return split;

  // Dry run: the same fold that the server and the app use. No write happens here.
  const view = applyPending(emptyState(file.group.id), [...split.create, ...split.replay]);
  if (view.failed.length > 0) return refuse('replay');
  const state = view.state;
  // The group data at the top of the file is the data at the end of the log (`group.updated`).
  if (
    state.group?.data.name !== file.group.name ||
    state.group.data.time_zone !== file.group.time_zone
  ) {
    return refuse('invalid');
  }
  const balances = computeBalances(everyExpense(state));
  const listed = new Map<string, number>(file.balances.map((row) => [row.member_id, row.amount]));
  const sameBalances =
    listed.size === file.balances.length &&
    listed.size === balances.size &&
    [...balances].every(([id, amount]) => listed.get(id) === amount);
  if (!sameBalances) return refuse('balances');

  const photos = livePhotosOf(log, split.create, toClient, creatorId);
  const counts = {
    eventCount: log.length,
    photoCount: photos.length,
    systemCount: kept.filter((e) => e.author_kind === 'system').length,
  };
  return {
    ok: true,
    file,
    ...split,
    photos,
    state,
    preview: buildPreview(file, state, counts),
  };
}

/** The photos the group shows at the end of the log, from a second dry run with photo events. */
function livePhotosOf(
  log: readonly ExportEvent[],
  create: readonly ClientEvent[],
  toClient: (e: ExportEvent) => ClientEvent,
  creatorId: string,
): LivePhoto[] {
  const added = new Map<string, ExportEvent>();
  for (const e of log) if (e.type === 'attachment.added') added.set(e.entity_id, e);
  if (added.size === 0) return [];
  const createIds = new Set(create.map((e) => e.id));
  const rest = log.filter((e) => !createIds.has(e.id)).map(toClient);
  const { state } = applyPending(emptyState(create[0]?.group_id ?? ''), [...create, ...rest]);
  return livePhotoRecords(state).flatMap((record) => {
    const event = added.get(record.id);
    if (event === undefined) return [];
    const author = event.author_member_id;
    const active = author !== null && state.members[author]?.archived === false;
    return [
      {
        id: record.id,
        eventId: event.id,
        authorMemberId: active ? author : creatorId,
        payload: record.data,
      },
    ];
  });
}

/** Each balance of `state` today, as Balances shows it, with the member's name and avatar tone. */
export function balanceRows(state: ProjectionState) {
  const tones = memberTones(state);
  return [...computeBalances(countedState(state, todayOf(state)))].map(([memberId, amount]) => ({
    memberId,
    name: state.members[memberId]?.data.name ?? '?',
    tone: tones.get(memberId) ?? 0,
    amount,
  }));
}

/** What the preview shows, from the dry run of the log. */
function buildPreview(
  file: ExportFile,
  state: ProjectionState,
  counts: { eventCount: number; photoCount: number; systemCount: number },
) {
  const expenses = Object.values(state.expenses).filter((e) => !e.deleted);
  const payments = Object.values(state.settlements).filter((p) => !p.deleted);
  const dates = [
    ...expenses.map((e) => e.data.expense_date),
    ...payments.map((p) => p.data.settled_date),
  ].sort();
  return {
    groupName: file.group.name,
    currency: file.group.base_currency,
    memberCount: Object.keys(state.members).length,
    expenseCount: expenses.length,
    paymentCount: payments.length,
    firstDate: dates[0] ?? null,
    lastDate: dates.at(-1) ?? null,
    ...counts,
    balances: balanceRows(state),
  };
}
