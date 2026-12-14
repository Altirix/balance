import { ClientEvent, newId, type StoredEvent } from '@balance/schema';
import { vi } from 'vitest';
import { BalanceDb, type OutboxRow } from '../../src/db/schema';
import { buildCreateGroupEvents } from '../../src/group/events';
import { saveGroup, toStoredEvent } from '../../src/group/local';
import { createSyncEngine, type SyncEngine, type SyncEngineOptions } from '../../src/sync/engine';
import { FakeServer } from './fake-server';

/** A valid canonical group token for tests. */
export const SYNC_TOKEN = 'AAAAAAAAAAAAAAAAAAAAAA';

/** The shared starting log: group, Ana, Ben, Chloe, and expense "Dinner" by Ana (seq 5). */
export interface World {
  groupId: string;
  ana: string;
  ben: string;
  chloe: string;
  dinner: string;
  seed: StoredEvent[];
  server: FakeServer;
}

const MAX_ORDER = Number.MAX_SAFE_INTEGER;

/** One category ID for every test expense. */
const CATEGORY = newId();

function envelope(groupId: string, entityId: string, author: string, device: string, base = 0) {
  return {
    id: newId(),
    group_id: groupId,
    entity_id: entityId,
    base_version: base,
    author_kind: 'member' as const,
    author_member_id: author,
    device_id: device,
    batch_id: null,
    client_ts: '2026-01-01T10:00:00.000Z',
    schema_version: 1,
  };
}

/** `expense.created` or `expense.updated` with an exact split between two members. */
export function expenseEvent(
  w: Pick<World, 'groupId'>,
  o: {
    type: 'expense.created' | 'expense.updated';
    id: string;
    author: string;
    device: string;
    base: number;
    payer: string;
    other: string;
    amount: number;
    title?: string;
  },
): ClientEvent {
  const half = Math.floor(o.amount / 2);
  const shares = [
    [o.payer, o.amount - half],
    [o.other, half],
  ] as const;
  const line = ([member_id, a]: readonly [string, number]) => ({
    member_id,
    amount: a,
    base_amount: a,
  });
  return ClientEvent.parse({
    ...envelope(w.groupId, o.id, o.author, o.device, o.base),
    type: o.type,
    entity_type: 'expense',
    payload: {
      title: o.title ?? 'Dinner',
      expense_date: '2026-01-05',
      category_id: CATEGORY,
      amount: o.amount,
      currency: 'GBP',
      rate: '1',
      rate_source: 'provider',
      base_amount: o.amount,
      payers: [line([o.payer, o.amount])],
      split: {
        method: 'exact',
        inputs: { participants: shares.map(([member_id, a]) => ({ member_id, amount: a })) },
      },
      shares: shares.map(line),
      items: [],
      preset_id: null,
      recurring_bill_id: null,
      occurrence_date: null,
      note: null,
    },
  });
}

/** Any client event: the envelope from `o`, the body as given. */
export function anyEvent(
  w: Pick<World, 'groupId'>,
  o: {
    type: string;
    entityType: string;
    entityId: string;
    author: string;
    device: string;
    base: number;
    payload: object;
  },
): ClientEvent {
  return ClientEvent.parse({
    ...envelope(w.groupId, o.entityId, o.author, o.device, o.base),
    type: o.type,
    entity_type: o.entityType,
    payload: o.payload,
  });
}

/** `settlement.created` or `settlement.updated`. */
export function settlementEvent(
  w: Pick<World, 'groupId'>,
  o: {
    type: 'settlement.created' | 'settlement.updated';
    id: string;
    author: string;
    device: string;
    base: number;
    from: string;
    to: string;
    amount: number;
  },
): ClientEvent {
  return ClientEvent.parse({
    ...envelope(w.groupId, o.id, o.author, o.device, o.base),
    type: o.type,
    entity_type: 'settlement',
    payload: {
      from_member_id: o.from,
      to_member_id: o.to,
      amount: o.amount,
      currency: 'GBP',
      rate: '1',
      base_amount: o.amount,
      settled_date: '2026-01-06',
      method: 'manual',
      note: null,
    },
  });
}

/** A fresh world: the seed log on a fake server. */
export function makeWorld(): World {
  const built = buildCreateGroupEvents({
    name: 'Flat 12',
    baseCurrency: 'GBP',
    timeZone: 'Europe/London',
    creatorName: 'Ana',
    otherNames: ['Ben', 'Chloe'],
    deviceId: 'device-a',
    now: new Date('2025-09-01T10:00:00Z'),
  });
  const seed = built.events.map((e, i) => toStoredEvent(e, i + 1));
  const [, anaEv, benEv, chloeEv] = built.events;
  const ana = String(anaEv?.entity_id);
  const ben = String(benEv?.entity_id);
  const chloe = String(chloeEv?.entity_id);
  const dinner = newId();
  const w = { groupId: built.groupId, ana, ben, chloe, dinner };
  const created = expenseEvent(w, {
    type: 'expense.created',
    id: dinner,
    author: ana,
    device: 'device-a',
    base: 0,
    payer: ana,
    other: ben,
    amount: 6000,
  });
  seed.push(toStoredEvent(created, seed.length + 1));
  return { ...w, seed, server: new FakeServer(built.groupId, SYNC_TOKEN, seed) };
}

/** One device: its own database with the seed log, a device ID and a chosen member. */
export interface Device {
  name: string;
  db: BalanceDb;
  deviceId: string;
  memberId: string;
}

let counter = 0;

/** Opens a device database seeded with the world's starting log. */
export async function makeDevice(
  w: World,
  memberId: string,
  deviceId: string,
  dbOrName: string | BalanceDb = `sync-test-${deviceId}-${++counter}-${newId()}`,
): Promise<Device> {
  const db = typeof dbOrName === 'string' ? new BalanceDb(dbOrName) : dbOrName;
  const dbName = db.name;
  await db.meta.put({ key: 'device_id', value: deviceId });
  await saveGroup(
    {
      groupId: w.groupId,
      token: SYNC_TOKEN,
      name: 'Flat 12',
      baseCurrency: 'GBP',
      events: w.seed,
      cursorSeq: w.seed.length,
      selectedMemberId: memberId,
    },
    db,
  );
  return { name: dbName, db, deviceId, memberId };
}

/** Writes an outbox row the way the command layer does: `pending`, next local order. */
export async function queue(db: BalanceDb, event: ClientEvent): Promise<void> {
  await db.transaction('rw', ['outbox'], async (tx) => {
    const last = await tx.outbox
      .where('[group_id+local_order]')
      .between([event.group_id, 0], [event.group_id, MAX_ORDER], true, true)
      .last();
    await tx.outbox.add({
      id: event.id,
      group_id: event.group_id,
      local_order: (last?.local_order ?? 0) + 1,
      state: 'pending',
      error: null,
      event,
    });
  });
}

/** Outbox rows of a database in local order. */
export async function outbox(db: BalanceDb): Promise<OutboxRow[]> {
  return db.outbox.orderBy('[group_id+local_order]').toArray();
}

/** Confirmed log of a database in seq order. */
export async function log(db: BalanceDb, groupId: string): Promise<StoredEvent[]> {
  return db.events
    .where('[group_id+seq]')
    .between([groupId, 0], [groupId, MAX_ORDER], true, true)
    .toArray();
}

/** An engine for tests: no DOM triggers, IndexedDB lease lock, fixed jitter. */
export function engineFor(
  w: World,
  device: Device,
  extra: Partial<SyncEngineOptions> = {},
): SyncEngine {
  const engine = createSyncEngine({
    groupId: w.groupId,
    db: device.db,
    target: null,
    lockMode: 'lease',
    reportStatus: false,
    random: () => 0.5,
    ...extra,
  });
  engines.push(engine);
  return engine;
}

const engines: SyncEngine[] = [];

/** Stops every engine made by `engineFor`. Call in `afterEach`. */
export function stopEngines(): void {
  engines.splice(0).forEach((e) => e.stop());
}

/** Routes `fetch` to the fake server. Undo with `vi.unstubAllGlobals()`. */
export function useServer(server: FakeServer): void {
  vi.stubGlobal('fetch', server.fetch);
}
