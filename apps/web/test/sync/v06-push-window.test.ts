import { newId, type ClientEvent, type PushResult } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PushOutcome } from '../../src/api/client';
import { queueOutbox } from '../../src/group/local';
import { PUSH_BATCH_MAX_EVENTS } from '../../src/sync/constants';
import { pushOutbox, type PushFn } from '../../src/sync/outbox';
import {
  makeDevice,
  makeWorld,
  outbox,
  settlementEvent,
  SYNC_TOKEN,
  type Device,
  type World,
} from './support';

/*
 * The push reads the outbox one window at a time (0.6 performance): the order, the skipping of
 * rows that do not wait, and the re-send of aborted rows must stay as they were.
 */

let w: World;
let a: Device;

beforeEach(async () => {
  w = makeWorld();
  a = await makeDevice(w, w.ana, 'device-a');
});
afterEach(() => {
  a.db.close();
});

function settlements(count: number): ClientEvent[] {
  return Array.from({ length: count }, (_, i) =>
    settlementEvent(w, {
      type: 'settlement.created',
      id: newId(),
      author: w.ana,
      device: a.deviceId,
      base: 0,
      from: w.ana,
      to: w.ben,
      amount: 100 + i,
    }),
  );
}

function result(id: string, seq: number | null, status: PushResult['status']): PushResult {
  return {
    id,
    status,
    seq,
    conflict: false,
    code: null,
    reason: null,
    entity_version: seq === null ? null : 1,
    server_ts: seq === null ? null : '2026-01-06T10:00:00.000Z',
    clock_ahead: false,
  } as PushResult;
}

/** A server that stores every event it gets, in the order it gets them. */
function recordingPush(): { push: PushFn; sent: string[][] } {
  const sent: string[][] = [];
  let seq = w.seed.length;
  const push: PushFn = async (_g, _t, events): Promise<PushOutcome> => {
    sent.push(events.map((e) => e.id));
    return {
      kind: 'accepted',
      headSeq: seq + events.length,
      results: events.map((e) => result(e.id, (seq += 1), 'inserted')),
    };
  };
  return { push, sent };
}

describe('push windows', () => {
  it('sends rows that come after more than a window of rows that do not wait', async () => {
    const skipped = settlements(PUSH_BATCH_MAX_EVENTS * 2 + 50);
    const waiting = settlements(3);
    await queueOutbox(a.db, w.groupId, [...skipped, ...waiting]);
    await a.db.outbox.bulkPut(
      (await outbox(a.db))
        .slice(0, skipped.length)
        .map((row) => ({ ...row, state: 'rejected' as const })),
    );
    const server = recordingPush();

    const summary = await pushOutbox(a.db, w.groupId, SYNC_TOKEN, server.push);

    expect(server.sent).toEqual([waiting.map((e) => e.id)]);
    expect(summary.requests).toBe(1);
  });

  it('sends a long outbox in local order, each event once', async () => {
    const events = settlements(PUSH_BATCH_MAX_EVENTS * 3 + 7);
    await queueOutbox(a.db, w.groupId, events);
    const server = recordingPush();

    await pushOutbox(a.db, w.groupId, SYNC_TOKEN, server.push);

    expect(server.sent.flat()).toEqual(events.map((e) => e.id));
    expect((await outbox(a.db)).every((row) => row.state === 'confirmed')).toBe(true);
  });

  it('sends aborted rows again before the rows that come after them', async () => {
    const events = settlements(PUSH_BATCH_MAX_EVENTS + 5);
    await queueOutbox(a.db, w.groupId, events);
    const refused = events[1] as ClientEvent;
    const sent: string[][] = [];
    let seq = w.seed.length;
    const push: PushFn = async (_g, _t, batch): Promise<PushOutcome> => {
      sent.push(batch.map((e) => e.id));
      if (sent.length > 1) {
        return {
          kind: 'accepted',
          headSeq: seq + batch.length,
          results: batch.map((e) => result(e.id, (seq += 1), 'inserted')),
        };
      }
      // First request: one event is invalid, so nothing is stored and the rest are aborted.
      return {
        kind: 'rejected',
        headSeq: seq,
        results: batch.map((e) => result(e.id, null, e.id === refused.id ? 'invalid' : 'aborted')),
      };
    };

    await pushOutbox(a.db, w.groupId, SYNC_TOKEN, push);

    const rest = events.filter((e) => e.id !== refused.id).map((e) => e.id);
    expect(sent.slice(1).flat()).toEqual(rest);
    expect((await a.db.outbox.get(refused.id))?.state).toBe('rejected');
  });
});
