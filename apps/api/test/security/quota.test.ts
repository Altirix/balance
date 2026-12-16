import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EVENT_ROW_OVERHEAD_BYTES, newId, PAYLOAD_STORAGE_RATIO } from '@balance/schema';
import { groups, events } from '../../src/db/schema/index';
import { eventStorageBytes } from '../../src/security/quota';
import { groupCreated, memberAdded, CREATOR, openTestDb, type TestDb } from '../db/helpers';
import { createGroup, createGroupRaw, limitsWith, makeApp, oneMember, push } from './helpers';

const PROBE = newId();
let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(async () => {
  await t.client.close();
});

const QUOTA_BODY = (message: string) => ({ error: { code: 'quota_exceeded', message } });

async function counters(groupId: string) {
  const [g] = await t.db.select().from(groups).where(eq(groups.id, groupId));
  const rows = await t.db.select().from(events).where(eq(events.groupId, groupId));
  return {
    headSeq: g?.headSeq ?? -1,
    storageBytes: g?.storageBytes ?? -1,
    stored: rows.length,
    sum: rows.reduce((s, r) => s + eventStorageBytes(r.payload), 0),
  };
}

describe('group quota', () => {
  it('counts payload bytes of stored events in the group counter', async () => {
    const app = makeApp(t, limitsWith());
    const g = await createGroup(app);
    expect((await push(app, g, [oneMember(g, 'M1'), oneMember(g, 'M2')])).status).toBe(200);
    const c = await counters(g.id);
    expect(c.stored).toBe(4);
    expect(c.storageBytes).toBe(c.sum);
    expect(c.storageBytes).toBeGreaterThan(0);
  });

  it('refuses a push over the event limit and stores none of it', async () => {
    const app = makeApp(t, limitsWith({}, { maxEventsPerGroup: 5 }));
    const g = await createGroup(app); // 2 events
    expect((await push(app, g, [oneMember(g, 'M1')])).status).toBe(200); // 3
    const before = await counters(g.id);
    const res = await push(app, g, [oneMember(g, 'M2'), oneMember(g, 'M3'), oneMember(g, 'M4')]);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual(QUOTA_BODY('This group has reached its event limit.'));
    expect(await counters(g.id)).toEqual(before);
    // A push that still fits is accepted: the refusal left nothing behind.
    expect((await push(app, g, [oneMember(g, 'M2'), oneMember(g, 'M3')])).status).toBe(200);
  });

  it('refuses a push over the member limit', async () => {
    const app = makeApp(t, limitsWith({}, { maxMembersPerGroup: 3 }));
    const g = await createGroup(app); // 1 member
    expect((await push(app, g, [oneMember(g, 'M1'), oneMember(g, 'M2')])).status).toBe(200);
    const before = await counters(g.id);
    const res = await push(app, g, [oneMember(g, 'M3')]);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual(QUOTA_BODY('This group has reached its member limit.'));
    expect(await counters(g.id)).toEqual(before);
  });

  it('refuses a push over the batch byte limit before any write', async () => {
    const one = eventStorageBytes(memberAdded(PROBE, 'M1').payload);
    const app = makeApp(t, limitsWith({}, { maxPushBatchBytes: one * 2 + 10 }));
    const g = await createGroup(makeApp(t, limitsWith()));
    const res = await push(app, g, [oneMember(g, 'M1'), oneMember(g, 'M2'), oneMember(g, 'M3')]);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({
      error: {
        code: 'batch_too_large',
        message: 'This request is too large. Send fewer events at a time.',
      },
    });
    expect((await counters(g.id)).stored).toBe(2);
  });

  it('refuses a group create over the batch byte limit and creates no group', async () => {
    const app = makeApp(t, limitsWith({}, { maxPushBatchBytes: 100 }));
    const { res, group } = await createGroupRaw(app);
    expect(res.status).toBe(413);
    const found = await t.db.select().from(groups).where(eq(groups.id, group.id));
    expect(found).toHaveLength(0);
  });

  it('refuses a push over the storage limit and keeps the counter equal to stored bytes', async () => {
    const probe = eventStorageBytes(memberAdded(PROBE, 'M0').payload);
    const create =
      eventStorageBytes(groupCreated(PROBE).payload) +
      eventStorageBytes(memberAdded(PROBE, 'Ana', CREATOR).payload);
    const app = makeApp(t, limitsWith({}, { maxGroupStorageBytes: create + probe * 3 + 5 }));
    const g = await createGroup(app);
    const res = await push(app, g, [
      oneMember(g, 'M1'),
      oneMember(g, 'M2'),
      oneMember(g, 'M3'),
      oneMember(g, 'M4'),
    ]);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual(QUOTA_BODY('This group has reached its storage limit.'));
    const c = await counters(g.id);
    expect(c.stored).toBe(2);
    expect(c.storageBytes).toBe(c.sum);
  });

  it('keeps the counter equal to stored bytes after concurrent pushes', async () => {
    const probe = eventStorageBytes(memberAdded(PROBE, 'M0').payload);
    const create =
      eventStorageBytes(groupCreated(PROBE).payload) +
      eventStorageBytes(memberAdded(PROBE, 'Ana', CREATOR).payload);
    const cap = create + probe * 3 + 5;
    const app = makeApp(t, limitsWith({}, { maxGroupStorageBytes: cap }));
    const g = await createGroup(app);
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => push(app, g, [oneMember(g, `M${i}`)])),
    );
    const ok = results.filter((r) => r.status === 200).length;
    const refused = results.filter((r) => r.status === 413).length;
    expect(ok).toBe(3);
    expect(refused).toBe(5);
    const c = await counters(g.id);
    expect(c.stored).toBe(2 + 3);
    expect(c.headSeq).toBe(5);
    expect(c.storageBytes).toBe(c.sum);
    expect(c.storageBytes).toBeLessThanOrEqual(cap);
  });

  it('accepts a retry of a stored push when the group is full', async () => {
    const app = makeApp(t, limitsWith({}, { maxEventsPerGroup: 3 }));
    const g = await createGroup(app);
    const e = oneMember(g, 'M1');
    expect((await push(app, g, [e])).status).toBe(200);
    const again = await push(app, g, [e]);
    expect(again.status).toBe(200);
    expect((await push(app, g, [oneMember(g, 'M2')])).status).toBe(413);
  });
});

describe('event byte count', () => {
  it('uses the shared ratio and row overhead of @balance/schema', () => {
    const payload = { name: 'x'.repeat(300) };
    const json = Buffer.byteLength(JSON.stringify(payload), 'utf8');
    const [num, den] = PAYLOAD_STORAGE_RATIO;
    expect(eventStorageBytes(payload)).toBe(
      Math.ceil((json * num) / den) + EVENT_ROW_OVERHEAD_BYTES,
    );
  });
});
