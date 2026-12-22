import {
  everyExpense,
  computeBalances,
  inactiveMembersIn,
  suggestMemberMapping,
} from '@balance/core';
import { MAX_PUSH_EVENTS, newId, type ClientEvent } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { buildExportFile } from '../src/features/export';
import {
  backupMembers,
  existingMembersOf,
  planReplace,
  prepareImport,
  type PreparedImport,
} from '../src/features/import';
import { batchRollbackEvents, prepareBatchRollback } from '../src/features/activity/rollback';
import { buildActivity, type LooseEvent } from '../src/features/activity/build';
import { memberTones } from '../src/group/local';
import { FakeServer } from './sync/fake-server';
import { richLog } from './export-support';
import { world, type World } from './world';

const NOW = new Date('2026-12-17T12:00:00Z');
const SHA = 'a'.repeat(64);

/** The backup file of a log, checked. */
function backupOf(log: World<string>): PreparedImport {
  const text = JSON.stringify(buildExportFile({ confirmed: log.events, pending: [], now: NOW }));
  const prepared = prepareImport(text, 'device-of-restorer');
  if (!prepared.ok) throw new Error(prepared.code);
  return prepared;
}

/** The first member mapping, as the restore screen suggests it. */
const suggestBackupMapping = (backup: PreparedImport, state: World<string>['state']) =>
  suggestMemberMapping({ members: backupMembers(backup) }, existingMembersOf(state));

/** A group with its own data: Ana and Ben, an expense, a payment, a category and a preset. */
function targetGroup(currency = 'GBP'): { log: World<string>; ana: string; ben: string } {
  const log = world({ name: 'Flat 12', currency, members: ['Ana', 'Ben'] });
  const ana = log.id('Ana');
  const ben = log.id('Ben');
  const categoryId = newId();
  log.add(categoryId, 'category.created', 'category', { name: 'Plants', icon: '🌱' });
  log.expense({
    title: 'Old shop',
    amount: 4000,
    categoryId,
    payers: { [ana]: 4000 },
    shares: { [ana]: 2000, [ben]: 2000 },
  });
  log.settlement({ from: ben, to: ana, amount: 1000 });
  log.add(newId(), 'preset.created', 'preset', {
    name: 'Halves',
    split: {
      method: 'weight',
      inputs: { participants: [ana, ben].map((m) => ({ member_id: m, thousandths: 1000 })) },
    },
  });
  return { log, ana, ben };
}

/** Sends every event of the plan to a server that holds the target group, as a device does. */
function send(log: World<string>, events: readonly ClientEvent[]): FakeServer {
  const server = new FakeServer(log.groupId, 'AAAAAAAAAAAAAAAAAAAAAA', log.events);
  for (let start = 0; start < events.length; start += MAX_PUSH_EVENTS) {
    for (const r of server.pushDirect(events.slice(start, start + MAX_PUSH_EVENTS))) {
      if (r.status !== 'inserted') throw new Error(`server refused ${r.id}: ${r.code}`);
    }
  }
  return server;
}

/** Balances by member name. */
const byName = (state: FakeServer['state']) =>
  new Map(
    [...computeBalances(everyExpense(state))].map(([id, amount]) => [
      state.members[id]?.data.name,
      amount,
    ]),
  );

describe('restore a backup into this group', () => {
  it('shows each balance after with the avatar tone the member keeps in this group', () => {
    // Arrange: Ana and Ben are here already; Chloe comes in new from the backup.
    const backup = backupOf(richLog().log);
    const { log, ana } = targetGroup();
    const choices = suggestBackupMapping(backup, log.state);
    const who = { groupId: log.groupId, memberId: ana, deviceId: 'device-of-ana', now: NOW };

    // Act
    const result = planReplace(backup, log.state, choices, who, SHA);
    if (!result.ok) throw new Error(`${result.code} ${result.detail ?? ''}`);
    const server = send(log, [...result.plan.before, ...result.plan.batch, ...result.plan.after]);

    // Assert
    const tones = memberTones(server.state);
    for (const row of result.plan.balances) {
      expect(row.tone, row.name).toBe(tones.get(row.memberId));
    }
    const tone = (name: string) => result.plan.balances.find((row) => row.name === name)?.tone;
    expect([tone('Ana'), tone('Ben'), tone('Chloe')]).toEqual([0, 1, 2]);
  });

  it('replaces the group data with the backup, and the server takes every event', () => {
    // Arrange
    const backup = backupOf(richLog().log);
    const { log, ana } = targetGroup();
    const choices = suggestBackupMapping(backup, log.state);
    const who = { groupId: log.groupId, memberId: ana, deviceId: 'device-of-ana', now: NOW };

    // Act
    const result = planReplace(backup, log.state, choices, who, SHA);
    if (!result.ok) throw new Error(`${result.code} ${result.detail ?? ''}`);
    const { plan } = result;
    const server = send(log, [...plan.before, ...plan.batch, ...plan.after]);

    // Assert
    const state = server.state;
    // Every balance is the backup's, give or take the odd cent of a split that moved (D10).
    const want = byName(backup.state);
    const got = byName(state);
    expect([...got.keys()].sort()).toEqual([...want.keys()].sort());
    for (const [name, amount] of want) {
      expect(Math.abs((got.get(name) ?? 0) - amount), String(name)).toBeLessThanOrEqual(2);
    }
    expect([...got.values()].reduce((a, b) => a + b, 0)).toBe(0);
    expect(plan.balances.map((b) => b.amount).sort((a, b) => a - b)).toEqual(
      [...got.values()].sort((a, b) => a - b),
    );
    const titles = Object.values(state.expenses)
      .filter((e) => !e.deleted)
      .map((e) => e.data.title);
    expect(titles).not.toContain('Old shop');
    expect(Object.values(state.settlements).filter((s) => !s.deleted)).toHaveLength(
      Object.values(backup.state.settlements).filter((s) => !s.deleted).length,
    );
    expect(
      Object.values(state.presets)
        .filter((p) => !p.deleted)
        .map((p) => p.data.name),
    ).toEqual(['Even']);
    expect(plan.replaced).toEqual({
      expenses: 1,
      payments: 1,
      categories: 1,
      presets: 1,
      bills: 0,
    });
  });

  it('keeps the group, its members and its link: matched members are not added again', () => {
    const backup = backupOf(richLog().log);
    const { log, ana, ben } = targetGroup();
    const choices = suggestBackupMapping(backup, log.state);
    const who = { groupId: log.groupId, memberId: ana, deviceId: 'device-of-ana', now: NOW };

    const result = planReplace(backup, log.state, choices, who, SHA);
    if (!result.ok) throw new Error(`${result.code} ${result.detail ?? ''}`);
    const state = send(log, [
      ...result.plan.before,
      ...result.plan.batch,
      ...result.plan.after,
    ]).state;

    expect(state.group?.data.name).toBe('Flat 12');
    const names = Object.values(state.members).map((m) => m.data.name);
    expect(names.filter((n) => n === 'Ana')).toHaveLength(1);
    expect(names.filter((n) => n === 'Ben')).toHaveLength(1);
    expect(names).toContain('Chloe');
    expect(state.members[ana]).toBeDefined();
    expect(state.members[ben]).toBeDefined();
  });

  it('keeps who wrote each comment and when, without deleted ones', () => {
    // Arrange: Ana restores a file with a comment by Ben and one he deleted.
    const old = world({ name: 'Old flat', members: ['Ana', 'Ben'] });
    const [shop, gone] = [newId(), newId()];
    const written = '2025-09-03T08:30:00.000Z';
    old
      .expense({ id: shop, title: 'Shop', amount: 2000, paidBy: 'Ana', split: ['Ana', 'Ben'] })
      .comment(shop, 'Two of us only', { author: 'Ben', ts: written })
      .comment(shop, 'Never mind', { id: gone, author: 'Ben' })
      .add(gone, 'comment.removed', 'comment', {}, { author: 'Ben' });
    const backup = backupOf(old);
    const { log, ana, ben } = targetGroup();
    const choices = suggestBackupMapping(backup, log.state);
    const who = { groupId: log.groupId, memberId: ana, deviceId: 'device-of-ana', now: NOW };

    // Act
    const result = planReplace(backup, log.state, choices, who, SHA);
    if (!result.ok) throw new Error(`${result.code} ${result.detail ?? ''}`);
    const { before, batch, after } = result.plan;
    const { state } = send(log, [...before, ...batch, ...after]);

    // Assert
    const restored = Object.values(state.expenses).find((e) => e.data.title === 'Shop');
    expect(Object.values(state.comments).map((c) => c.data)).toEqual([
      { expense_id: restored?.id, member_id: ben, written_at: written, text: 'Two of us only' },
    ]);
  });

  it('lists the events that replaced the group data in the commit, for undo', () => {
    const backup = backupOf(richLog().log);
    const { log, ana } = targetGroup();
    const choices = suggestBackupMapping(backup, log.state);
    const who = { groupId: log.groupId, memberId: ana, deviceId: 'device-of-ana', now: NOW };

    const result = planReplace(backup, log.state, choices, who, SHA);
    if (!result.ok) throw new Error(`${result.code} ${result.detail ?? ''}`);

    const commit = result.plan.batch.at(-1);
    expect(commit?.type).toBe('import.committed');
    const payload = commit?.payload as { source: string; replaced?: string[] };
    expect(payload.source).toBe('backup');
    expect(payload.replaced).toEqual(expect.arrayContaining(result.plan.before.map((e) => e.id)));
  });

  it('joins every restored member by their first expense, so no restored row shows them as not active', () => {
    // Arrange: a backup made from an import that joined everyone on the import day.
    const old = world({
      name: 'Old flat',
      members: ['Ana', 'Ben', 'Cleo'],
      on: '2026-12-17',
      at: '2026-01-05T10:00:00.000Z',
    });
    const ana = old.id('Ana');
    const ben = old.id('Ben');
    const cleo = old.id('Cleo');
    old.expense({
      title: 'Shop',
      date: '2023-08-14',
      amount: 2000,
      payers: { [ana]: 2000 },
      shares: { [ana]: 1000, [ben]: 1000 },
    });
    old.expense({
      title: 'Takeaway',
      date: '2026-11-27',
      amount: 3000,
      payers: { [cleo]: 3000 },
      shares: { [ana]: 1000, [ben]: 1000, [cleo]: 1000 },
    });
    const backup = backupOf(old);
    const { log, ana: hereAna } = targetGroup();
    const choices = suggestBackupMapping(backup, log.state);
    const who = { groupId: log.groupId, memberId: hereAna, deviceId: 'device-of-ana', now: NOW };

    // Act
    const result = planReplace(backup, log.state, choices, who, SHA);
    if (!result.ok) throw new Error(`${result.code} ${result.detail ?? ''}`);
    const { plan } = result;
    const state = send(log, [...plan.before, ...plan.batch, ...plan.after]).state;

    // Assert: Ana and Ben (matched) and Cleo (new) join on their first restored row.
    const firstJoin = (name: string) =>
      Object.values(state.members)
        .find((m) => m.data.name === name)
        ?.data.periods.map((p) => p.join_date)
        .sort()[0];
    expect(firstJoin('Ana')).toBe('2023-08-14');
    expect(firstJoin('Ben')).toBe('2023-08-14');
    expect(firstJoin('Cleo')).toBe('2026-11-27');
    const live = Object.values(state.expenses).filter((e) => !e.deleted);
    expect(live.flatMap((e) => inactiveMembersIn(state, e.data))).toEqual([]);
  });

  it('gives new IDs each time, so the same backup can be restored twice', () => {
    const backup = backupOf(richLog().log);
    const { log, ana } = targetGroup();
    const choices = suggestBackupMapping(backup, log.state);
    const who = { groupId: log.groupId, memberId: ana, deviceId: 'device-of-ana', now: NOW };

    const first = planReplace(backup, log.state, choices, who, SHA);
    const second = planReplace(backup, log.state, choices, who, SHA);
    if (!first.ok || !second.ok) throw new Error('refused');

    const ids = (r: typeof first) => new Set(r.ok ? r.plan.batch.map((e) => e.entity_id) : []);
    const shared = [...ids(first)].filter((id) => ids(second).has(id));
    // Only the members this group already has are the same.
    expect(shared).toEqual([]);
  });

  it('refuses a backup in another group currency', () => {
    const backup = backupOf(richLog().log);
    const { log, ana } = targetGroup('EUR');
    const choices = suggestBackupMapping(backup, log.state);
    const who = { groupId: log.groupId, memberId: ana, deviceId: 'device-of-ana', now: NOW };

    expect(planReplace(backup, log.state, choices, who, SHA)).toEqual({
      ok: false,
      code: 'currency',
    });
  });
});

describe('undo of a backup restore', () => {
  it('takes the backup out and brings this group data back, with the balances it had', () => {
    // Arrange: restore a backup into the group, as the server holds it.
    const backup = backupOf(richLog().log);
    const { log, ana } = targetGroup();
    const was = byName(log.state);
    const choices = suggestBackupMapping(backup, log.state);
    const who = { groupId: log.groupId, memberId: ana, deviceId: 'device-of-ana', now: NOW };
    const result = planReplace(backup, log.state, choices, who, SHA);
    if (!result.ok) throw new Error(result.code);
    const { plan } = result;
    const server = send(log, [...plan.before, ...plan.batch, ...plan.after]);

    // Act
    const prepared = prepareBatchRollback(server.state, plan.batchId, 'Europe/London');
    if (prepared === null) throw new Error('no undo');
    const author = { groupId: log.groupId, deviceId: 'device-of-ana', authorMemberId: ana };
    for (const r of server.pushDirect(batchRollbackEvents(author, prepared))) {
      expect(r.status, r.id).toBe('inserted');
    }

    // Assert
    const state = server.state;
    expect(prepared).toMatchObject({ restore: true, backExpenses: 1, backPayments: 1 });
    const now = byName(state);
    for (const [name, amount] of was) expect(now.get(name) ?? 0, String(name)).toBe(amount);
    const live = <T extends { deleted: boolean }>(records: Record<string, T>) =>
      Object.values(records).filter((r) => !r.deleted);
    expect(live(state.expenses).map((e) => e.data.title)).toEqual(['Old shop']);
    expect(live(state.presets).map((p) => p.data.name)).toEqual(['Halves']);
    const plants = Object.values(state.categories).find((c) => c.data.name === 'Plants');
    expect(plants?.archived).toBe(false);
    const chloe = Object.values(state.members).find((m) => m.data.name === 'Chloe');
    expect(chloe?.archived).toBe(true);
  });

  it('shows the whole restore as one Activity entry, with its undo', () => {
    const backup = backupOf(richLog().log);
    const { log, ana } = targetGroup();
    const choices = suggestBackupMapping(backup, log.state);
    const who = { groupId: log.groupId, memberId: ana, deviceId: 'device-of-ana', now: NOW };
    const result = planReplace(backup, log.state, choices, who, SHA);
    if (!result.ok) throw new Error(result.code);
    const server = send(log, [...result.plan.before, ...result.plan.batch, ...result.plan.after]);

    const model = buildActivity({
      groupId: log.groupId,
      events: server.log as unknown as LooseEvent[],
      outbox: [],
    });

    const newest = model.entries[0];
    expect(newest?.sentence).toMatch(/^Ana restored a backup of \d+ expenses$/);
    expect(newest?.undo).toEqual({ kind: 'batch', batchId: result.plan.batchId, restore: true });
    // The deletes of the restore are in that entry, not entries of their own.
    expect(model.entries.some((e) => e.sentence === 'Ana deleted Old shop')).toBe(false);
  });
});
