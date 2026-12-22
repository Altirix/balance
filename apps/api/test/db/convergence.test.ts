import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  everyExpense,
  applyEvent,
  applyPending,
  computeBalances,
  emptyState,
  planRollback,
  project,
  stampEvent,
  undoTarget,
  type ProjectionState,
} from '@balance/core';
import { ClientEvent, MAX_PULL_LIMIT, newId, type StoredEvent } from '@balance/schema';
import { appendEvents, readEvents, SERVER_CALLER } from '../../src/db/event-store';
import { rowToStoredEvent } from '../../src/db/stored-event';
import { createFoldingStateLoader, type GroupStateLoader } from '../../src/sync/state-loader';
import { CREATOR, expenseEvent, memberAdded, openTestDb, seedGroup, type TestDb } from './helpers';

/**
 * Property (D06, D07) on the real append path (PGlite): devices modelled with the core
 * (confirmed log plus outbox, `applyPending` for the base version) make random offline changes
 * and push and pull in random order. Some answers are lost, so the same events come again.
 * Checks: each event is stored once; every event a device made is stored or was refused; every
 * device that pulls the log has the same state; balances sum to 0; and the stored `seq`,
 * `entity_version`, and `conflict` equal the core model `stampEvent` that the web fake server
 * uses (apps/web/test/sync/fake-server.ts), so the web property tests run against a faithful
 * server.
 */

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
/** Conflicts over all seeds: the runs must make some, or they prove little. */
let conflicts = 0;
afterAll(async () => {
  expect(conflicts).toBeGreaterThan(0);
});

function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = s;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

interface Device {
  id: string;
  member: string;
  log: StoredEvent[];
  outbox: ClientEvent[];
  made: string[];
  refused: Set<string>;
}

/** Rewrites the author and device of a test event and checks it again. */
function by(device: Device, event: ClientEvent): ClientEvent {
  return ClientEvent.parse({
    ...event,
    author_member_id: device.member,
    device_id: device.id,
  });
}

function stateOf(groupId: string, device: Device): ProjectionState {
  return applyPending(project(device.log, groupId), device.outbox).state;
}

const SERVER_FIELDS: ReadonlySet<string> = new Set([
  'seq',
  'entity_version',
  'conflict',
  'server_ts',
]);

const SEEDS = [11, 23, 37, 41, 59, 73];
const STEPS = 45;

describe('convergence on the real event store (property)', () => {
  it.each(SEEDS)(
    'seed %i: exactly-once storage, no lost event, same state, zero-sum balances',
    async (seed) => {
      const rand = prng(seed);
      const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)] as T;
      const loader: GroupStateLoader = createFoldingStateLoader();
      const groupId = await seedGroup(t.db, loader);
      const ben = newId();
      const chloe = newId();
      const seedOut = await appendEvents(
        t.db,
        groupId,
        [memberAdded(groupId, 'Ben', ben), memberAdded(groupId, 'Chloe', chloe)],
        { loader, caller: SERVER_CALLER },
      );
      expect(seedOut.accepted).toBe(true);
      const members = [CREATOR, ben, chloe];
      const devices: Device[] = [
        { id: 'device-a1', member: CREATOR },
        { id: 'device-a2', member: CREATOR },
        { id: 'device-b1', member: ben },
        { id: 'device-c1', member: chloe },
      ].map((d) => ({ ...d, log: [], outbox: [], made: [], refused: new Set() }));

      const pull = async (device: Device) => {
        for (;;) {
          const after = device.log.at(-1)?.seq ?? 0;
          const page = await readEvents(t.db, groupId, after, MAX_PULL_LIMIT);
          const events = page.events.map(rowToStoredEvent);
          device.log.push(...events);
          const ids = new Set(events.map((e) => e.id));
          device.outbox = device.outbox.filter((e) => !ids.has(e.id));
          if (!page.hasMore) return;
        }
      };

      const push = async (device: Device, lose: boolean) => {
        if (device.outbox.length === 0) return;
        const batch = device.outbox.slice(0, 1 + Math.floor(rand() * 6));
        const out = await appendEvents(t.db, groupId, batch, { loader, caller: SERVER_CALLER });
        if (lose) return; // The answer is lost: the same events go again later.
        for (const r of out.results) {
          if (r.status === 'invalid' || r.status === 'id_reuse') {
            device.refused.add(r.id);
            device.outbox = device.outbox.filter((e) => e.id !== r.id);
          }
        }
        // Accepted events leave the outbox when the pull brings them, as on the web client.
      };

      const write = (device: Device) => {
        const state = stateOf(groupId, device);
        const live = Object.values(state.expenses).filter((e) => !e.deleted);
        const roll = rand();
        let event: ClientEvent | null = null;
        const other = pick(members.filter((m) => m !== device.member));
        const amount = 2 + Math.floor(rand() * 5000);
        if (roll < 0.25 || live.length === 0) {
          event = expenseEvent(groupId, 'expense.created', {
            payers: [[device.member, amount]],
            shares: [
              [device.member, amount - Math.floor(amount / 2)],
              [other, Math.floor(amount / 2)],
            ],
          });
        } else if (roll < 0.6) {
          const target = pick(live);
          event = expenseEvent(groupId, 'expense.updated', {
            id: target.id,
            baseVersion: target.version,
            payers: [[device.member, amount]],
            shares: [
              [device.member, amount - Math.floor(amount / 2)],
              [other, Math.floor(amount / 2)],
            ],
            title: rand() < 0.5 ? target.data.title : pick(['Lunch', 'Rent']),
          });
        } else if (roll < 0.75) {
          const target = pick(live);
          event = ClientEvent.parse({
            ...expenseEvent(groupId, 'expense.created', {
              payers: [[device.member, 1]],
              shares: [[device.member, 1]],
            }),
            type: 'expense.deleted',
            entity_id: target.id,
            base_version: target.version,
            payload: {},
          });
        } else {
          const target = pick(Object.values(state.expenses));
          const undo = target === undefined ? null : undoTarget(state, target.id);
          if (undo !== null) {
            const plan = planRollback(state, undo);
            event = ClientEvent.parse({
              ...expenseEvent(groupId, 'expense.created', {
                payers: [[device.member, 1]],
                shares: [[device.member, 1]],
              }),
              type: plan.event.type,
              entity_type: plan.event.entity_type,
              entity_id: plan.event.entity_id,
              base_version: plan.event.base_version,
              payload: plan.event.payload,
            });
          }
        }
        if (event === null) return;
        const mine = by(device, event);
        device.outbox.push(mine);
        device.made.push(mine.id);
      };

      for (let step = 0; step < STEPS; step++) {
        const device = pick(devices);
        const roll = rand();
        if (roll < 0.5) write(device);
        else if (roll < 0.8) await push(device, rand() < 0.2);
        else await pull(device);
      }
      // Stable network: push everything, then pull, twice.
      for (let round = 0; round < 2; round++) {
        for (const d of devices) {
          while (d.outbox.length > 0) {
            const before = d.outbox.length;
            await push(d, false);
            await pull(d);
            expect(d.outbox.length).toBeLessThan(before);
          }
        }
      }
      for (const d of devices) await pull(d);

      const server = (await readEvents(t.db, groupId, 0, MAX_PULL_LIMIT)).events.map(
        rowToStoredEvent,
      );
      expect(server.length).toBeLessThan(MAX_PULL_LIMIT);
      const ids = server.map((e) => e.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(server.map((e) => e.seq)).toEqual(server.map((_, i) => i + 1));
      const stored = new Set<string>(ids);

      // The real store stamps exactly like the core model.
      let model = emptyState(groupId);
      for (const e of server) {
        const client = Object.fromEntries(
          Object.entries(e).filter(([k]) => !SERVER_FIELDS.has(k)),
        ) as ClientEvent;
        const stamped = stampEvent(model, client, { seq: e.seq, serverTs: e.server_ts });
        expect([stamped.entity_version, stamped.conflict]).toEqual([e.entity_version, e.conflict]);
        model = applyEvent(model, e);
      }
      const final = project(server, groupId);
      expect([...computeBalances(everyExpense(final)).values()].reduce((x, y) => x + y, 0)).toBe(0);
      for (const d of devices) {
        expect(d.log).toEqual(server);
        expect(project(d.log, groupId)).toEqual(final);
        for (const id of d.made) expect(stored.has(id) !== d.refused.has(id)).toBe(true);
      }
      conflicts += server.filter((e) => e.conflict).length;
    },
    120_000,
  );
});
