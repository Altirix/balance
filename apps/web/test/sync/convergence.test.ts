import { everyExpense, computeBalances, planRollback, project, undoTarget } from '@balance/core';
import { newId, type ClientEvent, type StoredEvent } from '@balance/schema';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { BalanceDb } from '../../src/db/store';
import { loadState } from '../../src/group/local';
import type { SyncEngine } from '../../src/sync/engine';
import { loadSyncNotices } from '../../src/sync/notices';
import { isWaiting } from '../../src/sync/outbox';
import type { NetAction } from './fake-server';
import {
  anyEvent,
  engineFor,
  expenseEvent,
  log,
  makeDevice,
  makeWorld,
  outbox,
  queue,
  settlementEvent,
  stopEngines,
  useServer,
  type Device,
  type World,
} from './support';

/**
 * Property (D06, D07): N devices make random offline changes to shared entities and sync
 * in random order through a faulty network (offline, lost answers, server errors, page gaps,
 * crashes after `sending`). Once the network is stable, every device holds the server log and
 * the same projected state; balances sum to 0; each server event is stored once; no event a
 * device made is lost (it is on the server, or kept on that device as rejected); and each
 * conflict notice is on a device that made one of the two changes.
 * The fake server stamps and applies with core `stampEvent` and the reducer, as the API's event
 * store does; `apps/api/test/db/convergence.test.ts` checks the real store against that model.
 */

/** Small seeded PRNG (mulberry32), so a failing seed can be replayed. */
function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Actor {
  device: Device;
  engine: SyncEngine;
  /** Every event this device queued. */
  made: string[];
}

const SEEDS = Array.from({ length: 16 }, (_, i) => 7919 * (i + 1));
const STEPS = 60;

afterEach(() => {
  stopEngines();
  vi.unstubAllGlobals();
});

/** Across all seeds: the runs must make conflicts, notices, and rejections, or they prove little. */
const seen = { conflicts: 0, notices: 0, rejected: 0 };
afterAll(() => {
  expect(seen.conflicts).toBeGreaterThan(0);
  expect(seen.notices).toBeGreaterThan(0);
});

describe('convergence of N devices (property)', () => {
  it.each(SEEDS)(
    'seed %i: logs, states, and balances converge; nothing is lost or stored twice',
    async (seed) => {
      const rand = prng(seed);
      const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)] as T;
      const w: World = makeWorld();
      useServer(w.server);
      const actors: Actor[] = [];
      for (const [member, id] of [
        [w.ana, 'device-a1'],
        [w.ana, 'device-a2'],
        [w.ben, 'device-b'],
        [w.chloe, 'device-c'],
      ] as const) {
        const device = await makeDevice(w, member, id);
        actors.push({ device, engine: engineFor(w, device, { random: rand }), made: [] });
      }
      const members = [w.ana, w.ben, w.chloe];

      const localWrite = async (actor: Actor) => {
        const { db, memberId, deviceId } = actor.device;
        const state = await loadState(w.groupId, db);
        const expenses = Object.values(state.expenses);
        const live = expenses.filter((e) => !e.deleted);
        const settlements = Object.values(state.settlements).filter((s) => !s.deleted);
        const roll = rand();
        let event: ClientEvent | null = null;
        const other = pick(members.filter((m) => m !== memberId));
        if (roll < 0.15 || live.length === 0) {
          event = expenseEvent(w, {
            type: 'expense.created',
            id: newId(),
            author: memberId,
            device: deviceId,
            base: 0,
            payer: memberId,
            other,
            amount: 2 + Math.floor(rand() * 9000),
            title: pick(['Lunch', 'Taxi', 'Rent']),
          });
        } else if (roll < 0.45) {
          const target = pick(live);
          const payer = pick(members);
          event = expenseEvent(w, {
            type: 'expense.updated',
            id: target.id,
            author: memberId,
            device: deviceId,
            base: target.version,
            payer,
            other: pick(members.filter((m) => m !== payer)),
            amount: rand() < 0.3 ? target.data.amount : 2 + Math.floor(rand() * 9000),
            title: rand() < 0.5 ? target.data.title : pick(['Lunch', 'Dinner', 'Taxi']),
          });
        } else if (roll < 0.55) {
          const target = pick(live);
          event = anyEvent(w, {
            type: 'expense.deleted',
            entityType: 'expense',
            entityId: target.id,
            author: memberId,
            device: deviceId,
            base: target.version,
            payload: {},
          });
        } else if (roll < 0.62) {
          const target = pick(expenses);
          const undo = undoTarget(state, target.id);
          if (undo !== null) {
            const plan = planRollback(state, undo);
            event = anyEvent(w, {
              type: plan.event.type,
              entityType: plan.event.entity_type,
              entityId: plan.event.entity_id,
              author: memberId,
              device: deviceId,
              base: plan.event.base_version,
              payload: plan.event.payload,
            });
          }
        } else if (roll < 0.8 || settlements.length === 0) {
          event = settlementEvent(w, {
            type: 'settlement.created',
            id: newId(),
            author: memberId,
            device: deviceId,
            base: 0,
            from: memberId,
            to: other,
            amount: 1 + Math.floor(rand() * 5000),
          });
        } else if (roll < 0.9) {
          const target = pick(settlements);
          event = settlementEvent(w, {
            type: 'settlement.updated',
            id: target.id,
            author: memberId,
            device: deviceId,
            base: target.version,
            from: target.data.from_member_id,
            to: target.data.to_member_id,
            amount: 1 + Math.floor(rand() * 5000),
          });
        } else {
          const target = pick(members);
          const record = state.members[target];
          event = anyEvent(w, {
            type: 'member.updated',
            entityType: 'member',
            entityId: target,
            author: memberId,
            device: deviceId,
            base: record?.version ?? 1,
            payload: { name: pick(['Ana', 'Ben', 'Chloe', 'Cleo']), payment_handles: [] },
          });
        }
        if (event === null) return;
        await queue(db, event);
        actor.made.push(event.id);
      };

      const randomScript = (): NetAction[] => {
        if (rand() < 0.1) w.server.dropFromNextPull = 1 + Math.floor(rand() * w.server.log.length);
        return Array.from({ length: Math.floor(rand() * 3) }, () =>
          pick<NetAction>(['ok', 'ok', 'ok', 'offline', 'lose', { status: 503 }]),
        );
      };

      const crashAndReload = async (actor: Actor) => {
        const { db } = actor.device;
        const waiting = (await outbox(db)).filter(isWaiting);
        for (const row of waiting) await db.outbox.update(row.id, { state: 'sending' });
        actor.engine.stop();
        db.close();
        const reopened = new BalanceDb(actor.device.name);
        actor.device = { ...actor.device, db: reopened };
        actor.engine = engineFor(w, actor.device, { random: rand });
      };

      for (let step = 0; step < STEPS; step++) {
        const actor = pick(actors);
        const roll = rand();
        if (roll < 0.5) await localWrite(actor);
        else if (roll < 0.85) {
          w.server.script = randomScript();
          await actor.engine.syncNow();
        } else if (roll < 0.95) {
          w.server.script = randomScript();
          await Promise.all(actors.map((a) => a.engine.syncNow()));
        } else await crashAndReload(actor);
      }

      w.server.script = [];
      w.server.mode = 'ok';
      w.server.dropFromNextPull = null;
      for (let round = 0; round < 3; round++) {
        for (const a of actors) expect(await a.engine.syncNow('retry')).toBe('done');
      }

      const serverLog: StoredEvent[] = w.server.log;
      const serverState = project(serverLog, w.groupId);
      expect(serverState).toEqual(w.server.state);
      const ids = serverLog.map((e) => e.id);
      expect(new Set(ids).size).toBe(ids.length);
      const stored = new Set(ids);
      seen.conflicts += serverLog.filter((e) => e.conflict).length;
      const balances = computeBalances(everyExpense(serverState));
      expect([...balances.values()].reduce((x, y) => x + y, 0)).toBe(0);

      for (const a of actors) {
        const { db, deviceId } = a.device;
        expect(await log(db, w.groupId)).toEqual(serverLog);
        const state = await loadState(w.groupId, db);
        const rows = await outbox(db);
        // Only rejected rows may stay; they are not part of the state.
        expect(rows.every((r) => r.state === 'rejected')).toBe(true);
        expect(state).toEqual(serverState);
        expect(computeBalances(everyExpense(state))).toEqual(balances);
        const rejected = new Set(rows.map((r) => r.id));
        for (const id of a.made) {
          expect(stored.has(id as StoredEvent['id']) !== rejected.has(id)).toBe(true);
        }
        // A notice only on a device that made one of the two changes, never for a confirmation.
        const notices = await loadSyncNotices(db, w.groupId);
        seen.notices += notices.conflicts.length;
        seen.rejected += rows.length;
        for (const n of notices.conflicts) {
          const event = serverLog.find((e) => e.id === n.eventId) as StoredEvent;
          expect(event.conflict).toBe(true);
          const ownChange = n.kind === 'won' || n.kind === 'hidden';
          expect(event.device_id === deviceId, `${n.kind} notice`).toBe(ownChange);
          expect(n.rows.length).toBeGreaterThan(0);
        }
        expect(new Set(notices.conflicts.map((n) => n.eventId)).size).toBe(
          notices.conflicts.length,
        );
      }
      for (const a of actors) a.device.db.close();
    },
    60_000,
  );
});
