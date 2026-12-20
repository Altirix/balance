import { applyPending, computeBalances, emptyState } from '@balance/core';
import {
  ClientEvent,
  CreateGroupRequest,
  DEFAULT_CATEGORIES,
  EXPORT_VERSION,
  SEED_CATEGORIES,
  MAX_EXPORT_EVENTS,
  MAX_EXPORT_FILE_BYTES,
  MAX_PUSH_EVENTS,
  newId,
} from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '../src/db/store';
import { memberTones, loadEvents, loadOutbox } from '../src/group/local';
import { buildExportFile } from '../src/features/export';
import {
  ImportError,
  buildIdMap,
  planNewGroup,
  prepareImport,
  restoreNewGroup,
  type NewGroupPlan,
  type PreparedImport,
} from '../src/features/import';
import { newGroupToken } from '../src/group/link';
import { ImportServer } from './export-server';
import { LogMaker, richLog, subcategoryLog } from './export-support';
import { resetAll } from './helpers';

const NOW = new Date('2026-12-05T10:00:00.000Z');
const DEVICE = 'device-of-importer';

function exported(log: LogMaker): string {
  return JSON.stringify(buildExportFile({ confirmed: log.events, pending: [], now: NOW }));
}

function prepared(log: LogMaker): PreparedImport {
  const text = exported(log);
  const result = prepareImport(text, text.length, DEVICE);
  if (!result.ok) throw new Error(`refused: ${result.code}`);
  return result;
}

describe('prepareImport', () => {
  it('accepts an export and describes it', () => {
    const { log } = richLog();
    const p = prepared(log).preview;
    expect(p.groupName).toBe('Rich flat 2026');
    expect(p.currency).toBe('GBP');
    expect(p.memberCount).toBe(3);
    // Two photos in the history, one removed: only the one the group shows counts.
    expect(p.photoCount).toBe(1);
    expect(p.systemCount).toBe(1);
    expect(p.eventCount).toBe(log.events.length);
    const live = Object.values(log.state.expenses).filter((e) => !e.deleted);
    expect(p.expenseCount).toBe(live.length);
    expect(p.paymentCount).toBe(2);
    expect(p.balances).toHaveLength(3);
    const balances = computeBalances(log.state);
    for (const row of p.balances) expect(balances.get(row.memberId)).toBe(row.amount);
    expect(p.firstDate).toBe('2026-01-01');
  });

  it('gives each balance the avatar tone its member has on every other screen', () => {
    // Arrange
    const { log } = richLog();

    // Act
    const rows = prepared(log).preview.balances;

    // Assert
    const tones = memberTones(log.state);
    for (const row of rows) expect(row.tone, row.name).toBe(tones.get(row.memberId));
  });

  it('moves the creator member to the create request and drops photo events', () => {
    const { log, ana } = richLog();
    const result = prepared(log);
    expect(result.creatorId).toBe(ana);
    expect(result.create.map((e) => e.type)).toEqual(['group.created', 'member.added']);
    expect(result.create[1]?.entity_id).toBe(ana);
    expect(result.replay.some((e) => e.entity_type === 'attachment')).toBe(false);
    expect(result.create.length + result.replay.length).toBe(log.events.length - 3);
    // Device and author of every event come from this device and from members.
    for (const e of [...result.create, ...result.replay]) {
      expect(e.device_id).toBe(DEVICE);
      expect(e.author_kind).toBe('member');
      expect(e.author_member_id).not.toBeNull();
    }
  });

  it('refuses a file that is too large before it reads it', () => {
    const result = prepareImport('{}', MAX_EXPORT_FILE_BYTES + 1, DEVICE);
    expect(result).toMatchObject({ ok: false, code: 'too-large' });
  });

  it('refuses text that is not JSON, and JSON that is not an export', () => {
    expect(prepareImport('{nope', 5, DEVICE)).toMatchObject({ ok: false, code: 'not-json' });
    expect(prepareImport('[]', 2, DEVICE)).toMatchObject({ ok: false, code: 'not-export' });
    expect(prepareImport('{"format":"x","version":1}', 25, DEVICE)).toMatchObject({
      ok: false,
      code: 'not-export',
    });
  });

  it('refuses a newer version with its own message code', () => {
    const { log } = richLog();
    const file = JSON.parse(exported(log)) as Record<string, unknown>;
    file.version = EXPORT_VERSION + 1;
    const text = JSON.stringify(file);
    expect(prepareImport(text, text.length, DEVICE)).toMatchObject({
      ok: false,
      code: 'newer-version',
    });
  });

  it('refuses too many events before it parses them', () => {
    const { log } = richLog();
    const file = JSON.parse(exported(log)) as { events: unknown[] };
    file.events = new Array(MAX_EXPORT_EVENTS + 1).fill(file.events[0]);
    const text = JSON.stringify(file);
    expect(prepareImport(text, text.length, DEVICE)).toMatchObject({
      ok: false,
      code: 'too-many-events',
      limit: MAX_EXPORT_EVENTS,
    });
  });

  it('refuses any extra key such as a token', () => {
    const { log } = richLog();
    const file = { ...(JSON.parse(exported(log)) as object), token: 'AAAAAAAAAAAAAAAAAAAAAA' };
    const text = JSON.stringify(file);
    expect(prepareImport(text, text.length, DEVICE)).toMatchObject({ ok: false, code: 'invalid' });
  });

  it('refuses a changed balance table, a changed log, and a log that does not replay', () => {
    const { log } = richLog();
    const base = JSON.parse(exported(log)) as {
      balances: { member_id: string; amount: number }[];
      events: Record<string, unknown>[];
    };
    const check = (file: unknown, code: string) => {
      const text = JSON.stringify(file);
      expect(prepareImport(text, text.length, DEVICE)).toMatchObject({ ok: false, code });
    };

    const balances = structuredClone(base);
    (balances.balances[0] as { amount: number }).amount += 1;
    check(balances, 'balances');
    // A missing row or a row twice changes the table even when every amount listed is right.
    const missing = structuredClone(base);
    missing.balances.pop();
    check(missing, 'balances');
    const twice = structuredClone(base);
    twice.balances[1] = { ...(twice.balances[0] as { member_id: string; amount: number }) };
    check(twice, 'balances');

    // An expense edited by hand: the stated balances no longer match the history.
    const edited = structuredClone(base);
    const dinner = edited.events.find((e) => e.type === 'expense.created') as {
      payload: { payers: { amount: number; base_amount: number }[] };
    };
    dinner.payload.payers[0]!.base_amount += 10;
    check(edited, 'replay');

    const duplicate = structuredClone(base);
    duplicate.events[3] = { ...(duplicate.events[2] as object) };
    check(duplicate, 'invalid');

    const noMember = structuredClone(base);
    noMember.events = noMember.events.filter((e, i) => i !== 2 && i !== 3);
    check(noMember, 'replay');

    const stranger = structuredClone(base);
    (stranger.events[5] as { author_member_id: string }).author_member_id = newId();
    check(stranger, 'author');

    const wrongGroup = structuredClone(base) as typeof base & { group: { name: string } };
    wrongGroup.group.name = 'Other';
    check(wrongGroup, 'invalid');

    const wrongCurrency = structuredClone(base) as typeof base & {
      group: { base_currency: string };
    };
    wrongCurrency.group.base_currency = 'EUR';
    check(wrongCurrency, 'invalid');
  });

  it('refuses a log whose creator has no member.added', () => {
    const { log } = richLog();
    const file = JSON.parse(exported(log)) as { events: { type: string; entity_id: string }[] };
    const creator = (file.events[1] as { entity_id: string }).entity_id;
    file.events = file.events.filter(
      (e) => !(e.type === 'member.added' && e.entity_id === creator),
    );
    const text = JSON.stringify(file);
    expect(prepareImport(text, text.length, DEVICE)).toMatchObject({ ok: false });
  });

  it('keeps import.committed counts right when a photo event leaves a batch', () => {
    const log = new LogMaker();
    log.group('Flat');
    const ana = log.member('Ana');
    const ben = log.member('Ben');
    const batch = newId();
    const expense = log.expense({
      title: 'Imported',
      amount: 1000,
      payers: { [ana]: 1000 },
      shares: { [ana]: 500, [ben]: 500 },
      batchId: batch,
    });
    log.add(
      newId(),
      'attachment.added',
      'attachment',
      {
        owner_type: 'expense',
        owner_id: expense,
        mime: 'image/webp',
        bytes: 100,
        width: 10,
        height: 10,
        sha256: 'e'.repeat(64),
      },
      { batchId: batch },
    );
    log.add(
      batch,
      'import.committed',
      'batch',
      {
        source: 'splitwise',
        file_sha256: 'f'.repeat(64),
        event_count: 2,
      },
      { batchId: batch },
    );
    const p = prepared(log);
    const committed = p.replay.find((e) => e.type === 'import.committed');
    expect(committed?.payload).toMatchObject({ event_count: 1 });
  });
});

describe('id mapping', () => {
  const sorted = (ids: readonly string[]) => [...ids].sort();

  it('keeps the time part, the version, and the variant of a UUIDv7', () => {
    const old = newId();
    const map = buildIdMap([old], newId(), newId());
    const mapped = map.get(old) as string;
    expect(mapped).not.toBe(old);
    expect(mapped).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(mapped.slice(0, 20)).toBe(old.slice(0, 20));
  });

  it('is the same for the same inputs and differs for another group', () => {
    const olds = Array.from({ length: 20 }, () => newId());
    const [oldGroup, group] = [newId(), newId()];
    expect(buildIdMap(olds, oldGroup, group)).toEqual(buildIdMap(olds, oldGroup, group));
    const other = buildIdMap(olds, oldGroup, newId());
    expect(other.get(olds[0] as string)).not.toBe(
      buildIdMap(olds, oldGroup, group).get(olds[0] as string),
    );
  });

  it('keeps the order of the IDs, also for IDs that share one millisecond', () => {
    // Core breaks ties by the lowest member ID, so the order must not change.
    const prefix = '0190abcd-ef01-7123-8';
    const olds = ['fff', 'a00', '001', '5aa', '5ab'].map(
      (head, i) => `${prefix}${head}-${String(i).padStart(12, '0')}`,
    );
    const same = Array.from(
      { length: 50 },
      (_, i) => `${prefix}123-${String(i * 7).padStart(12, '0')}`,
    );
    const all = [...olds, ...same, ...Array.from({ length: 200 }, () => newId())];
    const map = buildIdMap(all, newId(), newId());
    const byOld = sorted(all);
    expect(byOld.map((id) => map.get(id))).toEqual(
      sorted(byOld.map((id) => map.get(id) as string)),
    );
    expect(new Set(map.values()).size).toBe(map.size);
  });

  it('leaves the default category IDs alone and maps the group ID to the new one', () => {
    const oldGroup = newId();
    const newGroup = newId();
    const seeds = DEFAULT_CATEGORIES.map((c) => c.entityId);
    const map = buildIdMap([...seeds, newId()], oldGroup, newGroup);
    expect(map.get(oldGroup)).toBe(newGroup);
    for (const id of seeds) expect(map.get(id)).toBe(id);
  });

  it('leaves the default sub-category IDs alone too (D37)', () => {
    const seeds = SEED_CATEGORIES.map((c) => c.entityId);
    const map = buildIdMap([...seeds, newId()], newId(), newId());
    for (const id of seeds) expect(map.get(id)).toBe(id);
  });

  it('gives every old ID its own new ID', () => {
    const olds = Array.from({ length: 5000 }, () => newId());
    const map = buildIdMap(olds, newId(), newId());
    expect(new Set(olds.map((o) => map.get(o))).size).toBe(olds.length);
  });
});

describe('planNewGroup', () => {
  it('maps the parent of a custom sub-category and keeps a default parent (D37)', () => {
    const { log, ids } = subcategoryLog();
    const plan = planNewGroup(prepared(log), newId());
    const events = [...plan.create, ...plan.replay];
    const created = events.filter((e) => e.type === 'category.created');
    const byName = (name: string) =>
      created.find((e) => e.type === 'category.created' && e.payload.name === name);
    const pets = byName('Pets');
    const vet = byName('Vet');
    const bins = byName('Bins');
    expect(pets?.entity_id).not.toBe(ids.pets);
    expect(vet?.type === 'category.created' && vet.payload.parent_id).toBe(pets?.entity_id);
    expect(bins?.type === 'category.created' && bins.payload.parent_id).toBe(ids.utilities);
    // The restored log folds, with the same tree.
    const folded = applyPending(emptyState(plan.groupId), events).state;
    expect(folded.categories[vet?.entity_id ?? '']?.data.parent_id).toBe(pets?.entity_id);
  });

  it('maps every ID, keeps text, and makes a valid create request', () => {
    const { log, ana, ben } = richLog();
    // A title that looks like a member ID is text. It must stay as it is.
    const p = prepared(log);
    const plan = planNewGroup(p, newId());
    const olds = new Set<string>();
    for (const e of log.events) {
      olds.add(e.id);
      olds.add(e.entity_id);
    }
    olds.add(log.groupId);
    const seeds = new Set(DEFAULT_CATEGORIES.map((c) => c.entityId));
    const text = JSON.stringify([...plan.create, ...plan.replay]);
    const seedIds = new Set<string>(seeds);
    const left = [...olds].filter((old) => !seedIds.has(old) && text.includes(old));
    // Only free text may hold an old ID: the dinner title and note name two members.
    expect([ana, ben]).toEqual(expect.arrayContaining(left));
    const dinner = plan.replay.find((e) => e.type === 'expense.created');
    expect(dinner?.type === 'expense.created' && dinner.payload.title).toContain(ana);
    expect(plan.create.every((e) => e.group_id === plan.groupId)).toBe(true);
    expect(CreateGroupRequest.safeParse({ events: plan.create }).success).toBe(true);
    for (const e of plan.replay) {
      expect(e.group_id).toBe(plan.groupId);
      expect(ClientEvent.safeParse(e).success).toBe(true);
    }
    const ids = [...plan.create, ...plan.replay].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('is deterministic for one file and one new group, and differs between groups', () => {
    const { log } = richLog();
    const p = prepared(log);
    const group = newId();
    expect(planNewGroup(p, group)).toEqual(planNewGroup(p, group));
    const other = planNewGroup(p, newId());
    expect(other.replay[0]?.id).not.toBe(planNewGroup(p, group).replay[0]?.id);
  });

  it('gives the same balances for the mapped members', () => {
    const { log } = richLog();
    const plan = planNewGroup(prepared(log), newId());
    const view = applyPending(emptyState(plan.groupId), [...plan.create, ...plan.replay]);
    expect(view.failed).toEqual([]);
    const source = computeBalances(log.state);
    const target = computeBalances(view.state);
    expect(target.size).toBe(source.size);
    for (const [oldId, amount] of source) {
      expect(target.get(plan.memberIds.get(oldId) as string)).toBe(amount);
    }
    // The rolled back batch stays rolled back, and deleted entries stay deleted.
    const live = (s: typeof log.state) => Object.values(s.expenses).filter((e) => !e.deleted);
    expect(
      live(view.state)
        .map((e) => e.data.title)
        .sort(),
    ).toEqual(
      live(log.state)
        .map((e) => e.data.title)
        .sort(),
    );
  });
});

/** Runs an import against the fake API with the real sync engine. */
async function runAgainst(plan: NewGroupPlan, token: string, server: ImportServer) {
  vi.stubGlobal('fetch', server.fetch);
  return restoreNewGroup(plan, token);
}

describe('restoreNewGroup', () => {
  beforeEach(resetAll);
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('makes a new group, pushes the rest in batches, and ends with equal balances', async () => {
    const log = new LogMaker();
    log.group('Big flat');
    const ana = log.member('Ana');
    const ben = log.member('Ben');
    for (let i = 0; i < 450; i += 1) {
      log.expense({
        title: `Item ${i}`,
        amount: 1000 + i,
        payers: { [i % 2 === 0 ? ana : ben]: 1000 + i },
        shares: { [ana]: 500, [ben]: 500 + i },
      });
    }
    const p = prepared(log);
    const plan = planNewGroup(p, newId());
    const token = newGroupToken();
    const server = new ImportServer();
    const progress: number[] = [];
    vi.stubGlobal('fetch', server.fetch);
    const outcome = await restoreNewGroup(plan, token, (sent) => progress.push(sent));
    expect(outcome).toEqual({ groupId: plan.groupId, refused: 0, waiting: 0, code: null });

    const remote = server.groups.get(plan.groupId);
    expect(remote?.log).toHaveLength(plan.create.length + plan.replay.length);
    const pushes = remote?.requests.filter((r) => r.kind === 'push') ?? [];
    expect(pushes.length).toBeGreaterThanOrEqual(3);
    for (const r of pushes) expect(r.ids.length).toBeLessThanOrEqual(MAX_PUSH_EVENTS);

    const source = computeBalances(log.state);
    const target = computeBalances(remote!.state);
    for (const [oldId, amount] of source) {
      expect(target.get(plan.memberIds.get(oldId) as string)).toBe(amount);
    }

    // The device holds the group, the token, the full log, and an empty outbox.
    const db = getDb();
    const row = await db.groups.get(plan.groupId);
    expect(row).toMatchObject({ token, name: 'Big flat', base_currency: 'GBP' });
    expect(row?.selected_member_id).toBeNull();
    expect(await loadOutbox(plan.groupId)).toEqual([]);
    expect((await loadEvents(plan.groupId)).length).toBe(remote?.log.length);
    expect(progress.at(-1)).toBe(plan.replay.length);
  });

  it('keeps every join date of the backup, so old expenses do not show members as not active', async () => {
    const log = new LogMaker();
    log.group('Old flat');
    const ana = log.member('Ana', '2023-08-01');
    const ben = log.member('Ben', '2023-08-14');
    log.expense({
      title: 'First shop',
      date: '2023-08-14',
      amount: 2000,
      payers: { [ana]: 2000 },
      shares: { [ana]: 1000, [ben]: 1000 },
    });
    const plan = planNewGroup(prepared(log), newId());
    const server = new ImportServer();

    await runAgainst(plan, newGroupToken(), server);

    const remote = server.groups.get(plan.groupId)!.state;
    const periodsOf = (oldId: string) =>
      remote.members[plan.memberIds.get(oldId) as string]?.data.periods;
    expect(periodsOf(ana)).toEqual([{ join_date: '2023-08-01', leave_date: null }]);
    expect(periodsOf(ben)).toEqual([{ join_date: '2023-08-14', leave_date: null }]);
  });

  it('keeps the new group and continues after a stall, with the same event IDs', async () => {
    const { log } = richLog();
    const plan = planNewGroup(prepared(log), newId());
    const token = newGroupToken();
    const server = new ImportServer();
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (/\/events/.test(url)) throw new TypeError('offline');
      return server.fetch(input, init);
    });
    await expect(restoreNewGroup(plan, token)).rejects.toMatchObject({ stage: 'send' });
    expect(await getDb().groups.get(plan.groupId)).toBeDefined();
    expect((await loadOutbox(plan.groupId)).length).toBe(plan.replay.length);

    const outcome = await runAgainst(plan, token, server);
    expect(outcome).toEqual({ groupId: plan.groupId, refused: 0, waiting: 0, code: null });
    const remote = server.groups.get(plan.groupId);
    expect(remote?.log).toHaveLength(plan.create.length + plan.replay.length);
    expect(new Set(remote?.log.map((e) => e.id)).size).toBe(remote?.log.length);
    expect(server.creates).toBe(2);
  });

  it('writes nothing when the group cannot be made', async () => {
    const { log } = richLog();
    const plan = planNewGroup(prepared(log), newId());
    const server = new ImportServer();
    server.failCreate = 500;
    await expect(runAgainst(plan, newGroupToken(), server)).rejects.toBeInstanceOf(ImportError);
    expect(await getDb().groups.count()).toBe(0);
    expect(await getDb().outbox.count()).toBe(0);
    expect(await getDb().events.count()).toBe(0);
  });

  it('leaves the judgement to the server: a refused event is counted, not hidden', async () => {
    const { log } = richLog();
    const plan = planNewGroup(prepared(log), newId());
    // Change one event after the local check, as a tampered plan would.
    const bad = plan.replay.findIndex((e) => e.type === 'settlement.created');
    const broken = structuredClone(plan.replay[bad]) as NewGroupPlan['replay'][number];
    (broken.payload as { from_member_id: string }).from_member_id = newId();
    const tampered: NewGroupPlan = {
      ...plan,
      replay: plan.replay.map((e, i) => (i === bad ? broken : e)),
    };
    const outcome = await runAgainst(tampered, newGroupToken(), new ImportServer());
    expect(outcome.refused).toBe(1);
    expect(outcome.waiting).toBe(0);
    expect(outcome.code).toBe('UNKNOWN_REFERENCE');
  });

  it('reports RATE_UNAVAILABLE first when the server has no rate history', async () => {
    const { log } = richLog();
    const plan = planNewGroup(prepared(log), newId());
    const server = new ImportServer();
    server.rejectWhen = (e) => (e.type === 'expense.created' ? 'RATE_UNAVAILABLE' : null);
    const outcome = await runAgainst(plan, newGroupToken(), server);
    expect(outcome.refused).toBeGreaterThan(0);
    expect(outcome.code).toBe('RATE_UNAVAILABLE');
  });
});
