import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { computeBalances, project } from '@balance/core';
import {
  ClientEvent,
  DEMO_REFUSED_CODE,
  DemoResponse,
  GroupResponse,
  InstanceResponse,
  newId,
  type StoredEvent,
} from '@balance/schema';
import type { Hono } from 'hono';
import type { LimitsConfig } from '../../src/config';
import { readEvents, toStoredEventJson } from '../../src/db/event-store';
import { dueForDeletion, inWarningPeriod } from '../../src/db/retention';
import { demoGroup, deletedGroups, groups } from '../../src/db/schema/index';
import { DEMO_REFUSED_REASON } from '../../src/demo/refuse';
import { readCurrentDemo, resetDemoGroup, type DemoResetWhen } from '../../src/demo/reset';
import { DEMO_SEED } from '../../src/demo/seed-data';
import { readerFromAnswers } from '../../src/scan/provider';
import { createScanService, type ScanService } from '../../src/scan/service';
import { createMemoryStorage } from '../../src/storage/memory';
import { createFoldingStateLoader } from '../../src/sync/state-loader';
import * as f from '../attachments/fixtures';
import { memberAdded, openTestDb, type TestDb } from '../db/helpers';
import { png } from '../scan/png';
import {
  createGroup,
  createGroupRaw,
  makeApp,
  pull,
  push,
  socket,
  type Group,
} from '../security/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';

const NOW = new Date('2026-12-07T12:00:00Z');
const IP = '198.51.100.7';

let t: TestDb;
const scans: ScanService[] = [];

beforeEach(async () => {
  t = await openTestDb();
});

afterEach(async () => {
  for (const s of scans.splice(0)) s.close();
  await t.client.close();
});

function limitsWith(
  demo: Partial<LimitsConfig['demo']> = {},
  quota: Partial<LimitsConfig['quota']> = {},
): LimitsConfig {
  return {
    ...PERMISSIVE_TEST_LIMITS,
    quota: { ...PERMISSIVE_TEST_LIMITS.quota, ...quota },
    demo: { ...PERMISSIVE_TEST_LIMITS.demo, ...demo },
  };
}

function reset(when: DemoResetWhen, limits = limitsWith(), loader = createFoldingStateLoader()) {
  return resetDemoGroup({ db: t.db, loader, limits, now: () => NOW }, when);
}

async function storedEvents(groupId: string): Promise<StoredEvent[]> {
  const page = await readEvents(t.db, groupId, 0, 500);
  return page.events.map((e) => toStoredEventJson(e) as unknown as StoredEvent);
}

/** An app with the demo on, the attachment routes, and a scan service whose calls are counted. */
function demoApp(limits = limitsWith(), on: () => boolean = () => true) {
  const calls: number[] = [];
  const scan = createScanService({
    reader: readerFromAnswers({
      maxPhotos: 1,
      async infer() {
        calls.push(1);
        return '{"items":[]}';
      },
    }),
    provider: 'anthropic',
    settings: { timeoutMs: 5_000, concurrency: 1, queueLength: 4 },
    limits: limits.scan,
    maxTrackedKeys: 1000,
  });
  scans.push(scan);
  const app = makeApp(t, limits, {
    demo: { enabled: on },
    scan,
    storage: createMemoryStorage(),
  });
  return { app, calls };
}

async function openDemo(app: Hono): Promise<Group> {
  const res = await app.request('/v1/demo', {}, socket(IP));
  expect(res.status).toBe(200);
  const body = DemoResponse.parse(await res.json());
  return { id: body.group_id, token: body.token };
}

function auth(g: Group, extra: Record<string, string> = {}) {
  return { authorization: `Bearer ${g.token}`, ...extra };
}

async function errorCode(res: Response): Promise<string | undefined> {
  return ((await res.json()) as { error?: { code?: string } }).error?.code;
}

describe('demo seed', () => {
  it('passes the server push validation and gives a realistic group', async () => {
    const out = await reset('missing');
    expect(out.created).toBe(true);
    const events = await storedEvents(out.demo.groupId);
    const state = project(events, out.demo.groupId);
    expect(state.group?.data.name).toBe(DEMO_SEED.group.name);
    const members = Object.values(state.members).map((m) => m.data.name);
    expect(members.sort()).toEqual([...DEMO_SEED.members].sort());
    const expenses = Object.values(state.expenses).map((e) => e.data);
    expect(expenses).toHaveLength(DEMO_SEED.expenses.length);
    // Equal split, item split with a service charge, a second currency, a custom category.
    expect(new Set(expenses.map((e) => e.split.method))).toEqual(new Set(['equal', 'item']));
    const item = expenses.find((e) => e.split.method === 'item');
    expect(item?.items.some((i) => i.kind === 'service')).toBe(true);
    expect(new Set(expenses.map((e) => e.currency))).toEqual(new Set(['EUR', 'GBP']));
    expect(Object.keys(state.categories)).toHaveLength(DEMO_SEED.categories.length);
    expect(Object.keys(state.settlements)).toHaveLength(DEMO_SEED.settlements.length);
    // Balances are not trivial: nobody is square, and they sum to 0.
    const balances = [...computeBalances(state).values()];
    expect(balances.every((b) => b !== 0)).toBe(true);
    expect(balances.reduce((a, b) => a + b, 0)).toBe(0);
    // Dates are relative to the reset, so the group always looks recent.
    expect(
      expenses.every((e) => e.expense_date < '2026-12-07' && e.expense_date >= '2026-11-30'),
    ).toBe(true);
  });
});

describe('demo reset', () => {
  it('makes the first demo group once, then keeps it until it is due', async () => {
    const first = await reset('missing');
    expect(first.created).toBe(true);
    expect(first.replaced).toBeNull();
    expect((await reset('missing')).created).toBe(false);
    expect((await reset('due')).created).toBe(false);
    const [row] = await t.db.select().from(groups).where(eq(groups.id, first.demo.groupId));
    expect(row?.demo).toBe(true);
    const hours = (first.demo.nextResetAt.getTime() - first.demo.resetAt.getTime()) / 3_600_000;
    expect(hours).toBe(PERMISSIVE_TEST_LIMITS.demo.resetHours);
  });

  it('a due reset replaces the group through the delete path; real groups are untouched', async () => {
    const { app } = demoApp();
    const real = await createGroup(app, IP);
    const realBefore = await (await pull(app, real, IP)).json();
    const old = await openDemo(app);
    await t.db.update(demoGroup).set({ nextResetAt: sql`now() - interval '1 minute'` });
    const out = await reset('due');
    expect(out.created).toBe(true);
    expect(out.replaced).toBe(old.id);
    expect(out.purgeFailures).toBe(0);
    // The old demo is gone: its token gets 410, its rows are purged, only a tombstone is left.
    const gone = await app.request(`/v1/groups/${old.id}`, { headers: auth(old) }, socket(IP));
    expect(gone.status).toBe(410);
    expect(await t.db.select().from(groups).where(eq(groups.id, old.id))).toEqual([]);
    expect((await t.db.select().from(deletedGroups)).length).toBe(1);
    // The start page now hands out the new one.
    const fresh = await openDemo(app);
    expect(fresh.id).toBe(out.demo.groupId);
    expect(fresh.token).not.toBe(old.token);
    // The real group did not change.
    expect(await (await pull(app, real, IP)).json()).toEqual(realBefore);
  });

  it('racing resets leave exactly one live demo group', async () => {
    const loaderA = createFoldingStateLoader();
    const loaderB = createFoldingStateLoader();
    const firsts = await Promise.all([
      reset('missing', limitsWith(), loaderA),
      reset('missing', limitsWith(), loaderB),
    ]);
    expect(firsts.filter((o) => o.created)).toHaveLength(1);
    expect(firsts[0]?.demo.groupId).toBe(firsts[1]?.demo.groupId);
    const nows = await Promise.all([
      reset('now', limitsWith(), loaderA),
      reset('now', limitsWith(), loaderB),
      reset('due', limitsWith(), loaderA),
    ]);
    expect(nows.filter((o) => o.created)).toHaveLength(2);
    const live = await t.db
      .select({ id: groups.id })
      .from(groups)
      .where(and(eq(groups.demo, true), isNull(groups.deletedAt)));
    expect(live).toHaveLength(1);
    expect((await readCurrentDemo(t.db))?.groupId).toBe(live[0]?.id);
    // Every replaced demo group was purged.
    expect(await t.db.select().from(groups).where(eq(groups.demo, true))).toHaveLength(1);
  });

  it('does not count against the instance group cap, and works at the cap', async () => {
    const { app } = demoApp(limitsWith({}, { maxInstanceGroups: 1 }));
    await openDemo(app);
    // The demo did not take the one place: a real group still fits.
    await createGroup(app, IP);
    const { res } = await createGroupRaw(app, IP);
    expect(res.status).toBe(413);
    // At the cap a reset still works.
    expect((await reset('now', limitsWith({}, { maxInstanceGroups: 1 }))).created).toBe(true);
  });

  it('an operator delete of the demo group drops the link; the next visitor gets a new one', async () => {
    const { app } = demoApp();
    const old = await openDemo(app);
    const { deleteGroupByOperator, finishGroupPurge } = await import('../../src/db/group-delete');
    await deleteGroupByOperator(t.db, old.id);
    expect(await readCurrentDemo(t.db)).toBeNull();
    await finishGroupPurge(t.db, null, old.id);
    expect(await t.db.select().from(demoGroup)).toEqual([]);
    expect((await openDemo(app)).id).not.toBe(old.id);
  });

  it('the retention rule never warns or deletes a demo group', async () => {
    const out = await reset('missing');
    await t.db
      .update(groups)
      .set({
        lastActivityAt: sql`now() - interval '5 years'`,
        retentionWarnedAt: sql`now() - interval '1 year'`,
      })
      .where(eq(groups.id, out.demo.groupId));
    const r = PERMISSIVE_TEST_LIMITS.retention;
    const hits = await t.db
      .select({ id: groups.id })
      .from(groups)
      .where(sql`${inWarningPeriod(r)} or ${dueForDeletion(r)}`);
    expect(hits).toEqual([]);
  });
});

describe('demo routes', () => {
  it('off: no demo route, the instance says so, and no rows are made', async () => {
    const off = makeApp(t, limitsWith());
    expect((await off.request('/v1/demo', {}, socket(IP))).status).toBe(404);
    const instance = InstanceResponse.parse(await (await off.request('/v1/instance')).json());
    expect(instance.demo).toBe(false);
    let on = false;
    const { app } = demoApp(limitsWith(), () => on);
    expect((await app.request('/v1/demo', {}, socket(IP))).status).toBe(404);
    expect(await t.db.select().from(demoGroup)).toEqual([]);
    expect(await t.db.select().from(groups)).toEqual([]);
    on = true;
    expect(InstanceResponse.parse(await (await app.request('/v1/instance')).json()).demo).toBe(
      true,
    );
  });

  it('on: the link opens the group, whose metadata names the demo and its next reset', async () => {
    const { app } = demoApp();
    const g = await openDemo(app);
    // The same group for every visitor.
    expect((await openDemo(app)).id).toBe(g.id);
    const res = await app.request(`/v1/groups/${g.id}`, { headers: auth(g) }, socket(IP));
    const body = GroupResponse.parse(await res.json());
    const current = await readCurrentDemo(t.db);
    expect(body.demo).toEqual({
      resets_at: current?.nextResetAt.toISOString(),
      reset_hours: PERMISSIVE_TEST_LIMITS.demo.resetHours,
    });
    const real = await createGroup(app, IP);
    const realRes = await app.request(`/v1/groups/${real.id}`, { headers: auth(real) }, socket(IP));
    expect(GroupResponse.parse(await realRes.json()).demo).toBeNull();
  });

  it('refuses uploads, PIN and link changes, delete, and the server scan, with no provider call', async () => {
    const { app, calls } = demoApp();
    const g = await openDemo(app);
    const json = (body: unknown) => ({
      method: 'POST',
      headers: auth(g, { 'content-type': 'application/json' }),
      body: JSON.stringify(body),
    });
    const bytes = f.webp();
    const upload = await app.request(
      `/v1/groups/${g.id}/attachments/${newId()}`,
      {
        method: 'PUT',
        headers: auth(g, { 'content-type': 'image/webp', 'x-attachment-sha256': f.sha256(bytes) }),
        body: bytes,
      },
      socket(IP),
    );
    const refused = [
      upload,
      await app.request(
        `/v1/groups/${g.id}/pin`,
        json({ new_pin: '123456', grant: g.token, device_id: 'device-demo-1' }),
        socket(IP),
      ),
      await app.request(
        `/v1/groups/${g.id}/pin/remove`,
        json({ current_pin: '123456' }),
        socket(IP),
      ),
      await app.request(
        `/v1/groups/${g.id}/link`,
        json({ token: g.token, grant: g.token, device_id: 'device-demo-1' }),
        socket(IP),
      ),
      await app.request(
        `/v1/groups/${g.id}/delete`,
        json({ confirm_name: DEMO_SEED.group.name }),
        socket(IP),
      ),
      await app.request(
        `/v1/groups/${g.id}/scan`,
        { method: 'POST', headers: auth(g, { 'content-type': 'image/png' }), body: png() },
        socket(IP),
      ),
    ];
    for (const res of refused) {
      expect(res.status).toBe(403);
      expect(await errorCode(res)).toBe(DEMO_REFUSED_CODE);
    }
    expect(calls).toEqual([]);
    // The group is still there and still open.
    expect((await app.request(`/v1/groups/${g.id}`, { headers: auth(g) }, socket(IP))).status).toBe(
      200,
    );
    // A real group on the same server still scans through the provider.
    const real = await createGroup(app, IP);
    const scan = await app.request(
      `/v1/groups/${real.id}/scan`,
      { method: 'POST', headers: auth(real, { 'content-type': 'image/png' }), body: png() },
      socket(IP),
    );
    expect(scan.status).toBe(202);
  });

  it('refuses photos, imports, and payment details in a push; takes the rest', async () => {
    const { app } = demoApp();
    const g = await openDemo(app);
    const state = project(await storedEvents(g.id), g.id);
    const author = Object.keys(state.members)[0] as string;
    const visitor = memberAdded(g.id, 'Visitor', newId(), author);
    const withHandle = ClientEvent.parse({
      ...visitor,
      id: newId(),
      entity_id: newId(),
      payload: { ...visitor.payload, payment_handles: [{ provider: 'paypal', value: 'someone' }] },
    });
    const imported = ClientEvent.parse({
      ...visitor,
      id: newId(),
      entity_id: newId(),
      batch_id: newId(),
    });
    const expenseId = Object.keys(state.expenses)[0] as string;
    const photo = ClientEvent.parse({
      ...visitor,
      id: newId(),
      entity_id: newId(),
      type: 'attachment.added',
      entity_type: 'attachment',
      payload: {
        owner_type: 'expense',
        owner_id: expenseId,
        mime: 'image/webp',
        bytes: 100,
        sha256: 'a'.repeat(64),
        width: 10,
        height: 10,
      },
    });
    for (const bad of [withHandle, imported, photo]) {
      const res = await push(app, g, [visitor, bad], IP);
      expect(res.status).toBe(422);
      const body = (await res.json()) as {
        results: { status: string; code: string; reason: string }[];
      };
      expect(body.results.map((r) => r.status)).toEqual(['aborted', 'invalid']);
      expect(body.results[1]).toMatchObject({ code: 'DEMO_REFUSED', reason: DEMO_REFUSED_REASON });
    }
    expect((await push(app, g, [visitor], IP)).status).toBe(200);
  });

  it('a demo group full to its own quota refuses pushes; a real group is unaffected', async () => {
    const seeded = await reset('missing');
    const seedCount = (await storedEvents(seeded.demo.groupId)).length;
    const limits = limitsWith({ maxEventsPerGroup: seedCount + 1 });
    const { app } = demoApp(limits);
    const g = await openDemo(app);
    const author = Object.keys(project(await storedEvents(g.id), g.id).members)[0] as string;
    expect((await push(app, g, [memberAdded(g.id, 'One', newId(), author)], IP)).status).toBe(200);
    const full = await push(app, g, [memberAdded(g.id, 'Two', newId(), author)], IP);
    expect(full.status).toBe(413);
    expect(await errorCode(full)).toBe('quota_exceeded');
    const real = await createGroup(app, IP);
    const many = Array.from({ length: seedCount + 5 }, (_, i) => memberAdded(real.id, `M${i}`));
    expect((await push(app, real, many, IP)).status).toBe(200);
  });
});
