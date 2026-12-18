import { project } from '@balance/core';
import { newId, type ClientEvent } from '@balance/schema';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BalanceDb } from '../../src/db/schema';
import { loadState } from '../../src/group/local';
import type { SyncEngine } from '../../src/sync/engine';
import { isWaiting } from '../../src/sync/waiting';
import type { NetAction } from './fake-server';
import {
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
}

const SEEDS = Array.from({ length: 24 }, (_, i) => 1009 * (i + 1));
const STEPS = 40;

afterEach(() => {
  stopEngines();
  vi.unstubAllGlobals();
});

describe('randomized sync property', () => {
  it.each(SEEDS)(
    'seed %i: once the network is stable, outboxes empty and every log equals the server log',
    async (seed) => {
      const rand = prng(seed);
      const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)] as T;
      const w: World = makeWorld();
      useServer(w.server);
      const actors: Actor[] = [];
      for (const [member, id] of [
        [w.ana, 'device-a'],
        [w.ben, 'device-b'],
      ] as const) {
        const device = await makeDevice(w, member, id);
        actors.push({ device, engine: engineFor(w, device, { random: rand }) });
      }

      const localWrite = async (actor: Actor) => {
        const { db, memberId, deviceId } = actor.device;
        const state = await loadState(w.groupId, db);
        const roll = rand();
        let event: ClientEvent;
        const settlements = Object.values(state.settlements).filter((s) => !s.deleted);
        if (roll < 0.4 || (roll >= 0.7 && settlements.length === 0)) {
          event = settlementEvent(w, {
            type: 'settlement.created',
            id: newId(),
            author: memberId,
            device: deviceId,
            base: 0,
            from: memberId,
            to: pick([w.ana, w.ben, w.chloe].filter((m) => m !== memberId)),
            amount: 1 + Math.floor(rand() * 10_000),
          });
        } else if (roll < 0.7) {
          event = expenseEvent(w, {
            type: 'expense.updated',
            id: w.dinner,
            author: memberId,
            device: deviceId,
            base: state.expenses[w.dinner]?.version ?? 1,
            payer: w.ana,
            other: w.ben,
            amount: 2 + Math.floor(rand() * 10_000),
          });
        } else {
          const target = pick(settlements);
          event = settlementEvent(w, {
            type: 'settlement.updated',
            id: target.id,
            author: memberId,
            device: deviceId,
            base: target.version,
            from: target.data.from_member_id,
            to: target.data.to_member_id,
            amount: 1 + Math.floor(rand() * 10_000),
          });
        }
        await queue(db, event);
      };

      const randomScript = (): NetAction[] => {
        // Sometimes the next pull page skips one seq (a broken proxy or server): a gap.
        if (rand() < 0.15) w.server.dropFromNextPull = 1 + Math.floor(rand() * w.server.log.length);
        return Array.from({ length: Math.floor(rand() * 4) }, () =>
          pick<NetAction>(['ok', 'ok', 'offline', 'lose', { status: 503 }]),
        );
      };

      /** The tab dies after marking rows `sending`; maybe the request reached the server. */
      const crashAndReload = async (actor: Actor) => {
        const { db } = actor.device;
        const waiting = (await outbox(db)).filter(isWaiting);
        for (const row of waiting) await db.outbox.update(row.id, { state: 'sending' });
        if (waiting.length > 0 && rand() < 0.5) w.server.pushDirect(waiting.map((r) => r.event));
        actor.engine.stop();
        db.close();
        const reopened = new BalanceDb(actor.device.name);
        actor.device = { ...actor.device, db: reopened };
        actor.engine = engineFor(w, actor.device, { random: rand });
      };

      /** Invariant at every step: the local log is a gapless prefix of the server log. */
      const checkPrefix = async (actor: Actor) => {
        const local = await log(actor.device.db, w.groupId);
        expect(local).toEqual(w.server.log.slice(0, local.length));
        const inLog = new Set(local.map((e) => e.id));
        expect(
          (await outbox(actor.device.db)).filter((r) =>
            inLog.has(r.id as (typeof local)[number]['id']),
          ),
        ).toEqual([]);
      };

      for (let step = 0; step < STEPS; step++) {
        const actor = pick(actors);
        const roll = rand();
        if (roll < 0.45) {
          await localWrite(actor);
        } else if (roll < 0.8) {
          w.server.script = randomScript();
          await actor.engine.syncNow();
        } else if (roll < 0.9) {
          w.server.script = randomScript();
          await Promise.all(actors.map((a) => a.engine.syncNow()));
        } else {
          await crashAndReload(actor);
        }
        for (const a of actors) await checkPrefix(a);
      }

      // The network becomes stable.
      w.server.script = [];
      w.server.mode = 'ok';
      w.server.dropFromNextPull = null;
      for (let round = 0; round < 3; round++) {
        for (const a of actors) expect(await a.engine.syncNow('retry')).toBe('done');
      }

      const serverState = project(w.server.log, w.groupId);
      for (const a of actors) {
        expect(await outbox(a.device.db)).toEqual([]);
        const local = await log(a.device.db, w.groupId);
        expect(local).toEqual(w.server.log);
        expect(project(local, w.groupId)).toEqual(serverState);
        expect(await loadState(w.groupId, a.device.db)).toEqual(serverState);
      }
      expect(serverState).toEqual(w.server.state);
      expect(new Set(w.server.log.map((e) => e.id)).size).toBe(w.server.log.length);
      for (const a of actors) a.device.db.close();
    },
    30_000,
  );
});
