import { applyPending, computeBalances, emptyState, type ProjectionState } from '@balance/core';
import {
  ExportFile,
  ExportHeader,
  EXPORT_VERSION,
  MAX_EXPORT_EVENTS,
  MAX_EXPORT_FILE_BYTES,
  type ClientEvent,
  type ExportEvent,
} from '@balance/schema';
import { keepCommittedBatches } from './batches';

/** Why a file was refused. The screen turns each code into a sentence. */
export type ImportErrorCode =
  | 'too-large'
  | 'not-json'
  | 'not-export'
  | 'newer-version'
  | 'too-many-events'
  | 'invalid'
  | 'replay'
  | 'balances'
  | 'creator'
  | 'author';

/** A file that cannot be imported. Nothing was written. */
export interface ImportRefusal {
  readonly ok: false;
  readonly code: ImportErrorCode;
  /** Number for the message (the limit), when the code has one. */
  readonly limit?: number;
}

/** What the preview shows, from the dry run of the log. */
interface ImportPreview {
  readonly groupName: string;
  readonly currency: string;
  readonly memberCount: number;
  readonly expenseCount: number;
  readonly paymentCount: number;
  readonly eventCount: number;
  readonly firstDate: string | null;
  readonly lastDate: string | null;
  /** `attachment.added` events that are left out, because photo files are not in the file. */
  readonly photoCount: number;
  /** Events written by the recurring worker. They show the creator as author after the import. */
  readonly systemCount: number;
  readonly balances: readonly {
    readonly memberId: string;
    readonly name: string;
    readonly amount: number;
  }[];
}

/**
 * A file that passed every check, in the form the plan maps. IDs are still the ones of the file.
 */
export interface PreparedImport {
  readonly ok: true;
  readonly file: ExportFile;
  /** Member who made the group. Authors `group.created` and the first `member.added`. */
  readonly creatorId: string;
  /** `group.created` and the creator's `member.added`: the events of the create request. */
  readonly create: readonly [ClientEvent, ClientEvent];
  /** All other events in log order, without photo events. */
  readonly replay: readonly ClientEvent[];
  readonly preview: ImportPreview;
}

/** Parses the text of a file and checks everything before anything is written. */
export function prepareImport(
  text: string,
  byteLength: number,
  deviceId: string,
): PreparedImport | ImportRefusal {
  if (byteLength > MAX_EXPORT_FILE_BYTES) {
    return { ok: false, code: 'too-large', limit: MAX_EXPORT_FILE_BYTES };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, code: 'not-json' };
  }
  const header = ExportHeader.safeParse(json);
  if (!header.success) return { ok: false, code: 'not-export' };
  if (header.data.version > EXPORT_VERSION) return { ok: false, code: 'newer-version' };

  const events = (json as { events?: unknown }).events;
  if (Array.isArray(events) && events.length > MAX_EXPORT_EVENTS) {
    return { ok: false, code: 'too-many-events', limit: MAX_EXPORT_EVENTS };
  }
  const parsed = ExportFile.safeParse(json);
  if (!parsed.success) return { ok: false, code: 'invalid' };
  return prepareFile(parsed.data, deviceId);
}

type Refusal = { ok: false; code: ImportRefusal['code'] };
const refuse = (code: ImportRefusal['code']): Refusal => ({ ok: false, code });

/** The log starts with this group's `group.created`, and no event ID is used twice. */
function logShapeOk(log: readonly ExportEvent[], file: ExportFile): boolean {
  const first = log[0];
  if (
    first === undefined ||
    first.type !== 'group.created' ||
    String(first.entity_id) !== String(file.group.id) ||
    first.payload.base_currency !== file.group.base_currency
  ) {
    return false;
  }
  return new Set(log.map((e) => e.id)).size === log.length;
}

/** `import.committed` counts the events of its batch. Photo events leave a batch smaller. */
function batchSizesOf(kept: readonly ExportEvent[]): Map<string, number> {
  const sizes = new Map<string, number>();
  for (const e of kept) {
    if (e.batch_id !== null && e.type !== 'import.committed' && e.type !== 'batch.rolled_back') {
      sizes.set(e.batch_id, (sizes.get(e.batch_id) ?? 0) + 1);
    }
  }
  return sizes;
}

interface Sorted {
  create: ClientEvent[];
  replay: ClientEvent[];
  systemCount: number;
}

/**
 * The two events of the create request (the group and its creator), then the rest to replay in
 * order. Refuses an author who is not a member yet, and an empty import batch.
 */
function sortEvents(
  kept: readonly ExportEvent[],
  createEvents: ReadonlySet<ExportEvent>,
  creatorId: string,
  toClient: (e: ExportEvent) => ClientEvent,
): Sorted | Refusal {
  const sorted: Sorted = { create: [], replay: [], systemCount: 0 };
  const members = new Set<string>();
  for (const e of kept) {
    if (e.author_kind === 'system') sorted.systemCount += 1;
    const client = toClient(e);
    if (createEvents.has(e)) {
      // The create request wants the creator as author of both events.
      sorted.create.push({
        ...client,
        author_kind: 'member',
        author_member_id: creatorId,
      } as ClientEvent);
      if (e.type === 'member.added') members.add(e.entity_id);
      continue;
    }
    const problem = replayProblem(client, members);
    if (problem !== null) return refuse(problem);
    if (client.type === 'member.added') members.add(client.entity_id);
    sorted.replay.push(client);
  }
  return sorted;
}

/** Why the server would refuse an event to replay, or null. */
function replayProblem(
  client: ClientEvent,
  members: ReadonlySet<string>,
): 'author' | 'replay' | null {
  const author = client.author_member_id;
  // The server refuses an author that is not yet a member (AUTHOR_NOT_MEMBER). A member may add
  // themself.
  const addsSelf = client.type === 'member.added' && String(author) === String(client.entity_id);
  if (author !== null && !members.has(author) && !addsSelf) return 'author';
  if (client.type === 'import.committed' && client.payload.event_count < 1) return 'replay';
  return null;
}

/** Checks a parsed file against the rules of the log and the balances it states. */
export function prepareFile(file: ExportFile, deviceId: string): PreparedImport | ImportRefusal {
  // An older file can hold the events of a batch that never committed. They are left out.
  const log = keepCommittedBatches(file.events);
  const first = log[0];
  if (first === undefined || !logShapeOk(log, file)) return refuse('invalid');

  const creatorId = first.author_member_id;
  const creatorAdded =
    creatorId === null
      ? undefined
      : log.find((e) => e.type === 'member.added' && String(e.entity_id) === String(creatorId));
  if (creatorId === null || creatorAdded === undefined) return refuse('creator');

  // Photo files are not in the file, so the server would refuse the photo events.
  const kept = log.filter((e) => e.entity_type !== 'attachment');
  const photoCount = log.filter((e) => e.type === 'attachment.added').length;
  const batchSize = batchSizesOf(kept);
  const toClient = (e: ExportEvent): ClientEvent =>
    ({
      ...withoutReceiptPictures(e),
      group_id: file.group.id,
      device_id: deviceId,
      ...(e.author_kind === 'system' ? { author_kind: 'member', author_member_id: creatorId } : {}),
      ...(e.type === 'import.committed'
        ? { payload: { ...e.payload, event_count: batchSize.get(e.entity_id) ?? 0 } }
        : {}),
    }) as ClientEvent;

  const sorted = sortEvents(kept, new Set([first, creatorAdded]), creatorId, toClient);
  if ('ok' in sorted) return sorted;
  const { create, replay, systemCount } = sorted;
  const [createFirst, createSecond] = create;
  if (createFirst === undefined || createSecond === undefined || create.length !== 2) {
    return refuse('creator');
  }
  // `kept` is in log order, so group.created comes first; the creator member comes second.
  const ordered: [ClientEvent, ClientEvent] =
    createFirst.type === 'group.created'
      ? [createFirst, createSecond]
      : [createSecond, createFirst];

  // Dry run: the same fold that the server and the app use. No write happens here.
  const view = applyPending(emptyState(file.group.id), [...ordered, ...replay]);
  if (view.failed.length > 0) return refuse('replay');
  const state = view.state;
  // The group data at the top of the file is the data at the end of the log (`group.updated`).
  if (
    state.group?.data.name !== file.group.name ||
    state.group.data.time_zone !== file.group.time_zone
  ) {
    return refuse('invalid');
  }
  const balances = computeBalances(state);
  if (!sameBalances(balances, file.balances)) return refuse('balances');

  return {
    ok: true,
    file,
    creatorId,
    create: ordered,
    replay,
    preview: buildPreview(file, log.length, state, balances, photoCount, systemCount),
  };
}

/**
 * The event without receipt pictures and line positions (02 Architecture 9.6): photo files are
 * not in the file, so a restored expense names no picture. Positions are display data only, so
 * money and balances stay the same.
 */
function withoutReceiptPictures(e: ExportEvent): ExportEvent {
  const payload = e.payload as { split?: { method?: string; inputs?: Record<string, unknown> } };
  const split = payload.split;
  if (split?.method !== 'item' || split.inputs === undefined) return e;
  const {
    receipt_pictures: pictures,
    items,
    ...rest
  } = split.inputs as {
    receipt_pictures?: unknown;
    items?: Record<string, unknown>[];
  };
  const placed = Array.isArray(items) && items.some((i) => 'position' in i);
  if (pictures === undefined && !placed) return e;
  const bare = Array.isArray(items)
    ? items.map((i) => {
        const { position, ...line } = i;
        void position;
        return line;
      })
    : items;
  return {
    ...e,
    payload: { ...payload, split: { ...split, inputs: { ...rest, items: bare } } },
  } as ExportEvent;
}

function sameBalances(
  balances: ReadonlyMap<string, number>,
  listed: ExportFile['balances'],
): boolean {
  if (balances.size !== listed.length) return false;
  const seen = new Set<string>();
  for (const row of listed) {
    if (seen.has(row.member_id) || balances.get(row.member_id) !== row.amount) return false;
    seen.add(row.member_id);
  }
  return true;
}

function buildPreview(
  file: ExportFile,
  eventCount: number,
  state: ProjectionState,
  balances: ReadonlyMap<string, number>,
  photoCount: number,
  systemCount: number,
): ImportPreview {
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
    eventCount,
    firstDate: dates[0] ?? null,
    lastDate: dates[dates.length - 1] ?? null,
    photoCount,
    systemCount,
    balances: [...balances].map(([memberId, amount]) => ({
      memberId,
      name: state.members[memberId]?.data.name ?? '?',
      amount,
    })),
  };
}
