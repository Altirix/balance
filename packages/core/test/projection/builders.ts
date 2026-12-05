import { ClientEvent, type EventBody, type StoredEvent } from '@balance/schema';
import {
  applyEvent,
  currentEntityVersion,
  emptyState,
  stampEvent,
  type ProjectionState,
} from '../../src/index';

/** Deterministic lower-case UUIDv7 for tests. `kind` keeps IDs of one sort together. */
export function uid(kind: number, n: number): string {
  const head = kind.toString(16).padStart(8, '0');
  return `${head}-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
}

/** ID kinds for `uid`. */
export const KIND = { group: 1, member: 2, entity: 3, event: 4, batch: 5, item: 6 } as const;

/** The test group. */
export const GROUP_ID = uid(KIND.group, 1);
/** A second group, for wrong-group checks. */
export const OTHER_GROUP_ID = uid(KIND.group, 2);

/** Event body for one event type, with a loosely typed payload for test input. */
export type Body = {
  type: EventBody['type'];
  entity_type: EventBody['entity_type'];
  payload: object;
};

/** Envelope fields a test can override. */
export interface EnvelopeOptions {
  readonly id?: string;
  readonly groupId?: string;
  readonly baseVersion?: number;
  readonly batchId?: string | null;
  readonly author?: string;
  readonly device?: string;
}

let eventCounter = 0;

/** Returns a fresh event ID. */
export function nextEventId(): string {
  eventCounter += 1;
  return uid(KIND.event, eventCounter);
}

/** Builds and schema-checks a client event. Base version defaults to the current version. */
export function clientEvent(
  state: ProjectionState,
  entityId: string,
  body: Body,
  options: EnvelopeOptions = {},
): ClientEvent {
  const batchId = options.batchId ?? null;
  const key = {
    type: body.type,
    entity_type: body.entity_type,
    entity_id: entityId,
    batch_id: batchId,
    base_version: 0,
  } as Parameters<typeof currentEntityVersion>[1];
  return ClientEvent.parse({
    id: options.id ?? nextEventId(),
    group_id: options.groupId ?? GROUP_ID,
    entity_id: entityId,
    base_version: options.baseVersion ?? currentEntityVersion(state, key),
    author_kind: 'member',
    author_member_id: options.author ?? uid(KIND.member, 1),
    device_id: options.device ?? 'deviceAAAA',
    batch_id: batchId,
    client_ts: '2026-01-01T00:00:00.000Z',
    schema_version: 1,
    ...body,
  });
}

/** Builds a log by stamping and applying events as the server would. */
export class LogBuilder {
  state: ProjectionState;
  readonly events: StoredEvent[] = [];

  constructor(state: ProjectionState = emptyState()) {
    this.state = state;
  }

  /** Next seq to assign. */
  get nextSeq(): number {
    return this.events.length + 1;
  }

  /** Stamps a client event with the next seq without applying it. */
  stamp(event: ClientEvent): StoredEvent {
    return stampEvent(this.state, event, {
      seq: this.nextSeq,
      serverTs: '2026-01-02T00:00:00.000Z',
    });
  }

  /** Builds, stamps, and applies one event. Returns the stored event. */
  add(entityId: string, body: Body, options: EnvelopeOptions = {}): StoredEvent {
    const stored = this.stamp(clientEvent(this.state, entityId, body, options));
    this.state = applyEvent(this.state, stored);
    this.events.push(stored);
    return stored;
  }
}

/** Equal split payload lines: payer pays all, shares as given. Base currency amounts. */
export function expensePayload(
  amount: number,
  payer: string,
  shares: readonly (readonly [string, number])[],
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    title: 'Groceries',
    expense_date: '2026-01-10',
    category_id: uid(KIND.entity, 9999),
    amount,
    currency: 'EUR',
    rate: '1',
    rate_source: 'manual',
    base_amount: amount,
    payers: [{ member_id: payer, amount, base_amount: amount }],
    split: {
      method: 'equal',
      inputs: { participants: shares.map(([member_id]) => ({ member_id })) },
    },
    shares: shares.map(([member_id, a]) => ({ member_id, amount: a, base_amount: a })),
    items: [],
    preset_id: null,
    recurring_bill_id: null,
    occurrence_date: null,
    note: null,
    ...extra,
  };
}

/** Settlement payload in EUR. */
export function settlementPayload(from: string, to: string, amount: number) {
  return {
    from_member_id: from,
    to_member_id: to,
    amount,
    currency: 'EUR',
    rate: '1',
    base_amount: amount,
    settled_date: '2026-01-20',
    method: 'manual',
    note: null,
  };
}

/** Member payload with one open period. */
export function memberPayload(name: string, join = '2026-01-01') {
  return { name, periods: [{ join_date: join, leave_date: null }], payment_handles: [] };
}

/** Event body helper. Pass the entity type for `entity.rolled_back`. */
export function body(
  type: Body['type'],
  payload: object = {},
  entityType?: Body['entity_type'],
): Body {
  const fallback = type === 'import.committed' ? 'batch' : type.split('.')[0];
  return { type, entity_type: entityType ?? (fallback as Body['entity_type']), payload };
}

/** Body of `entity.rolled_back` for an entity of `entityType`. */
export function rollbackBody(entityType: Body['entity_type'], targetEventId: string): Body {
  return body('entity.rolled_back', { target_event_id: targetEventId }, entityType);
}

/** Builder with group G (EUR) and members Ana and Ben (Ana has the lower ID). */
export function flatGroup(): { log: LogBuilder; ana: string; ben: string } {
  const log = new LogBuilder(emptyState(GROUP_ID));
  const ana = uid(KIND.member, 1);
  const ben = uid(KIND.member, 2);
  log.add(
    GROUP_ID,
    body('group.created', {
      name: 'Flat 3',
      base_currency: 'EUR',
      time_zone: 'Europe/Berlin',
    }),
  );
  log.add(ana, body('member.added', memberPayload('Ana')), { author: ana });
  log.add(ben, body('member.added', memberPayload('Ben')), { author: ana });
  return { log, ana, ben };
}

const SERVER_FIELDS = ['seq', 'server_ts', 'entity_version', 'conflict'] as const;

/** The client event that a stored event was made from: the stored event without server fields. */
export function toClientEvent(event: StoredEvent): ClientEvent {
  const rest: Record<string, unknown> = { ...event };
  for (const key of SERVER_FIELDS) delete rest[key];
  return rest as unknown as ClientEvent;
}
