import { computeBalances } from '@balance/core';
import { MAX_PUSH_EVENTS, newId, type ClientEvent } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  backupMembers,
  buildExportFile,
  planReplace,
  prepareImport,
  suggestBackupChoices,
  type PreparedImport,
} from '../src/features/export';
import { FakeServer } from './sync/fake-server';
import { LogMaker, richLog } from './export-support';

const NOW = new Date('2026-12-17T12:00:00Z');
const SHA = 'a'.repeat(64);

/** The backup file of a log, checked. */
function backupOf(log: LogMaker): PreparedImport {
  const text = JSON.stringify(buildExportFile({ confirmed: log.events, pending: [], now: NOW }));
  const prepared = prepareImport(text, text.length, 'device-of-restorer');
  if (!prepared.ok) throw new Error(prepared.code);
  return prepared;
}

/** A group with its own data: Ana and Ben, an expense, a payment, a category and a preset. */
function targetGroup(currency = 'GBP'): { log: LogMaker; ana: string; ben: string } {
  const log = new LogMaker();
  log.group('Flat 12', currency);
  const ana = log.member('Ana');
  const ben = log.member('Ben');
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
function send(log: LogMaker, events: readonly ClientEvent[]): FakeServer {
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
    [...computeBalances(state)].map(([id, amount]) => [state.members[id]?.data.name, amount]),
  );

describe('restore a backup into this group', () => {
  it('replaces the group data with the backup, and the server takes every event', () => {
    // Arrange
    const backup = backupOf(richLog().log);
    const { log, ana } = targetGroup();
    const choices = suggestBackupChoices(backupMembers(backup), log.state);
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
    expect(Object.values(state.presets).filter((p) => !p.deleted).map((p) => p.data.name)).toEqual([
      'Even',
    ]);
    expect(plan.replaced).toEqual({ expenses: 1, payments: 1, categories: 1, presets: 1, bills: 0 });
  });

  it('keeps the group, its members and its link: matched members are not added again', () => {
    const backup = backupOf(richLog().log);
    const { log, ana, ben } = targetGroup();
    const choices = suggestBackupChoices(backupMembers(backup), log.state);
    const who = { groupId: log.groupId, memberId: ana, deviceId: 'device-of-ana', now: NOW };

    const result = planReplace(backup, log.state, choices, who, SHA);
    if (!result.ok) throw new Error(`${result.code} ${result.detail ?? ''}`);
    const state = send(log, [...result.plan.before, ...result.plan.batch, ...result.plan.after])
      .state;

    expect(state.group?.data.name).toBe('Flat 12');
    const names = Object.values(state.members).map((m) => m.data.name);
    expect(names.filter((n) => n === 'Ana')).toHaveLength(1);
    expect(names.filter((n) => n === 'Ben')).toHaveLength(1);
    expect(names).toContain('Chloe');
    expect(state.members[ana]).toBeDefined();
    expect(state.members[ben]).toBeDefined();
  });

  it('lists the events that replaced the group data in the commit, for undo', () => {
    const backup = backupOf(richLog().log);
    const { log, ana } = targetGroup();
    const choices = suggestBackupChoices(backupMembers(backup), log.state);
    const who = { groupId: log.groupId, memberId: ana, deviceId: 'device-of-ana', now: NOW };

    const result = planReplace(backup, log.state, choices, who, SHA);
    if (!result.ok) throw new Error(`${result.code} ${result.detail ?? ''}`);

    const commit = result.plan.batch.at(-1);
    expect(commit?.type).toBe('import.committed');
    const payload = commit?.payload as { source: string; replaced?: string[] };
    expect(payload.source).toBe('backup');
    expect(payload.replaced).toEqual(
      expect.arrayContaining(result.plan.before.map((e) => e.id)),
    );
  });

  it('gives new IDs each time, so the same backup can be restored twice', () => {
    const backup = backupOf(richLog().log);
    const { log, ana } = targetGroup();
    const choices = suggestBackupChoices(backupMembers(backup), log.state);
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
    const choices = suggestBackupChoices(backupMembers(backup), log.state);
    const who = { groupId: log.groupId, memberId: ana, deviceId: 'device-of-ana', now: NOW };

    expect(planReplace(backup, log.state, choices, who, SHA)).toEqual({
      ok: false,
      code: 'currency',
    });
  });
});
