import {
  everyExpense,
  allocate,
  applyEvent,
  applyPending,
  computeBalances,
  emptyState,
  summarize,
  stampEvent,
} from '@balance/core';
import { MAX_PUSH_EVENTS, categoryById, newId, type StoredEvent } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { buildExportFile } from '../src/features/export';
import { backupIdMap, planNewGroup, prepareImport } from '../src/features/import';
import { FakeServer } from './sync/fake-server';
import { prng, subcategoryLog } from './export-support';
import { world, type World } from './world';

/** Names with characters that spreadsheets and parsers dislike. */
const NAMES = [
  'Ana',
  '=Ben',
  '+Chloe, "Jr"',
  '@Dan',
  "O'Neil",
  '-Eve',
  'Fay\nx'.replace('\n', ' '),
  'Gus',
];
const CURRENCIES = ['GBP', 'GBP', 'EUR', 'JPY', 'KWD', 'USD'] as const;
const RATES: Record<string, string> = {
  GBP: '1',
  EUR: '0.8571',
  JPY: '0.0052',
  KWD: '2.5',
  USD: '0.79',
};

/** A random valid group log: expenses, refunds, payments, edits, deletes, restores, rollbacks. */
function randomLog(seed: number): World<string> {
  const rnd = prng(seed);
  const int = (min: number, max: number) => min + Math.floor(rnd() * (max - min + 1));
  const pick = <T>(list: readonly T[]): T => list[int(0, list.length - 1)] as T;

  const log = world({ name: `Group ${seed}`, members: [] });
  const count = int(2, 6);
  const members: string[] = [];
  for (let i = 0; i < count; i += 1)
    members.push(log.member(NAMES[(seed + i) % NAMES.length] as string).last.entity_id);

  /** Random lines that sum to `total`, over a random subset of members. */
  const lines = (total: number, subset: readonly string[]): Record<string, number> => {
    const weights: number[] = subset.map(() => int(0, 5) + (rnd() < 0.3 ? 0 : 1));
    if (weights.reduce((a, b) => a + b, 0) === 0) weights[0] = 1;
    const parts = allocate(Math.abs(total), subset, weights);
    return Object.fromEntries(subset.map((id, i) => [id, Math.sign(total) * (parts[i] as number)]));
  };
  const some = () => {
    const n = int(1, members.length);
    return [...members].sort(() => rnd() - 0.5).slice(0, n);
  };

  const live: string[] = [];
  const removed: string[] = [];
  const payments: string[] = [];
  const steps = int(5, 40);
  for (let i = 0; i < steps; i += 1) {
    const roll = rnd();
    if (roll < 0.5) {
      const currency = pick(CURRENCIES);
      const refund = rnd() < 0.1;
      const amount = (refund ? -1 : 1) * int(1, 500_000);
      const id = log.expense({
        title: `Expense ${i}`,
        amount,
        currency,
        rate: RATES[currency] as string,
        rateSource: currency === 'GBP' ? 'provider' : rnd() < 0.3 ? 'provisional' : 'manual',
        payers: lines(amount, some()),
        shares: lines(amount, some()),
        date: `2026-0${int(1, 9)}-${String(int(10, 28))}`,
        author: rnd() < 0.15 ? 'system' : members[int(0, members.length - 1)],
        note: rnd() < 0.3 ? `note ${i}` : null,
      }).last.entity_id;
      live.push(id);
    } else if (roll < 0.65) {
      const from = pick(members);
      const to = pick(members.filter((m) => m !== from));
      if (to !== undefined) {
        const currency = pick(CURRENCIES);
        payments.push(
          log.settlement({
            from,
            to,
            amount: int(1, 100_000),
            currency,
            rate: RATES[currency] as string,
          }).last.entity_id,
        );
      }
    } else if (roll < 0.75 && live.length > 0) {
      const id = pick(live);
      const first = log.events.find((e) => e.entity_id === id) as StoredEvent;
      log.editExpense(id, { title: `Edited ${i}` });
      if (rnd() < 0.5) log.rollback('expense', id, first.id);
    } else if (roll < 0.85 && live.length > 0) {
      const id = live.splice(int(0, live.length - 1), 1)[0] as string;
      log.remove('expense', id);
      removed.push(id);
    } else if (roll < 0.9 && removed.length > 0) {
      const id = removed.splice(int(0, removed.length - 1), 1)[0] as string;
      log.restore('expense', id);
      live.push(id);
    } else if (roll < 0.95 && payments.length > 0) {
      log.remove('settlement', payments.splice(int(0, payments.length - 1), 1)[0] as string);
    }
  }
  return log;
}

/** The server stays the judge: a fake server takes the create request and the pushes. */
function judge(plan: ReturnType<typeof planNewGroup>): FakeServer {
  let state = emptyState(plan.groupId);
  const stored: StoredEvent[] = [];
  for (const [index, e] of plan.create.entries()) {
    const s = stampEvent(state, e, { seq: index + 1, serverTs: '2026-01-01T00:00:00.000Z' });
    state = applyEvent(state, s);
    stored.push(s);
  }
  const server = new FakeServer(plan.groupId, 'AAAAAAAAAAAAAAAAAAAAAA', stored);
  for (let start = 0; start < plan.replay.length; start += MAX_PUSH_EVENTS) {
    const results = server.pushDirect(plan.replay.slice(start, start + MAX_PUSH_EVENTS));
    for (const r of results) {
      if (r.status !== 'inserted') throw new Error(`server refused ${r.id}: ${r.code}`);
    }
  }
  return server;
}

describe('JSON export then import', () => {
  it('gives equal balances for random groups', () => {
    const stats: number[] = [];
    for (let seed = 1; seed <= 150; seed += 1) {
      const log = randomLog(seed);
      stats.push(log.events.length);
      const text = JSON.stringify(
        buildExportFile({
          confirmed: log.events,
          pending: [],
          now: new Date('2026-12-05T00:00:00Z'),
        }),
      );
      const prepared = prepareImport(text, 'device-of-importer');
      if (!prepared.ok) throw new Error(`seed ${seed}: ${prepared.code}`);
      const plan = planNewGroup(prepared, newId());
      const server = judge(plan);

      const source = computeBalances(everyExpense(log.state));
      const target = computeBalances(everyExpense(server.state));
      expect(target.size, `seed ${seed}`).toBe(source.size);
      for (const [oldId, amount] of source) {
        expect(target.get(backupIdMap(prepared, plan.groupId)(oldId)), `seed ${seed}`).toBe(amount);
      }

      // The same people, the same live entries, the same sums.
      const liveOf = (state: typeof log.state) => ({
        expenses: Object.values(state.expenses)
          .filter((e) => !e.deleted)
          .map((e) => `${e.data.title}|${e.data.amount}|${e.data.base_amount}`)
          .sort(),
        payments: Object.values(state.settlements)
          .filter((s) => !s.deleted)
          .map((s) => `${s.data.amount}|${s.data.base_amount}`)
          .sort(),
        names: Object.values(state.members)
          .map((m) => m.data.name)
          .sort(),
      });
      expect(liveOf(server.state), `seed ${seed}`).toEqual(liveOf(log.state));

      // Importing the same file again into the same new group gives the same events.
      expect(planNewGroup(prepared, plan.groupId), `seed ${seed}`).toEqual(plan);
    }
    // The seeds make small and large logs, so the property is not checked on one shape only.
    expect(Math.min(...stats)).toBeLessThan(15);
    expect(Math.max(...stats)).toBeGreaterThan(40);
  });

  it('survives a second round trip: the new group exports and imports again', () => {
    const log = randomLog(7);
    const text = JSON.stringify(
      buildExportFile({
        confirmed: log.events,
        pending: [],
        now: new Date('2026-12-05T00:00:00Z'),
      }),
    );
    const first = prepareImport(text, 'device-of-importer');
    if (!first.ok) throw new Error(first.code);
    const server = judge(planNewGroup(first, newId()));
    const again = JSON.stringify(
      buildExportFile({
        confirmed: server.log,
        pending: [],
        now: new Date('2026-12-06T00:00:00Z'),
      }),
    );
    const second = prepareImport(again, 'device-of-importer');
    if (!second.ok) throw new Error(second.code);
    const plan = planNewGroup(second, newId());
    const view = applyPending(emptyState(plan.groupId), [...plan.create, ...plan.replay]);
    expect(view.failed).toEqual([]);
    expect([...computeBalances(everyExpense(view.state)).values()]).toEqual([
      ...computeBalances(everyExpense(log.state)).values(),
    ]);
  });

  it('keeps sub-categories: the parent of each and the breakdown in the summary (D37)', () => {
    const { log } = subcategoryLog();
    const text = JSON.stringify(
      buildExportFile({
        confirmed: log.events,
        pending: [],
        now: new Date('2026-12-05T00:00:00Z'),
      }),
    );
    const prepared = prepareImport(text, 'device-of-importer');
    if (!prepared.ok) throw new Error(prepared.code);
    // The fake server folds every event, so a parent that broke I27 would be refused here.
    const server = judge(planNewGroup(prepared, newId()));

    // Custom categories get new IDs, so the comparison is by name.
    const parents = (state: typeof log.state) => {
      const nameOf = (id: string | undefined) =>
        id === undefined ? null : (state.categories[id]?.data.name ?? id);
      return Object.values(state.categories)
        .map((c) => `${c.data.name} < ${String(nameOf(c.data.parent_id))}`)
        .sort();
    };
    expect(parents(server.state)).toEqual(parents(log.state));
    expect(parents(server.state)).toEqual([
      `Bins < ${categoryById('utilities').entityId}`,
      'Pets < null',
      'Vet < Pets',
    ]);

    const breakdown = (state: typeof log.state) =>
      summarize(everyExpense(state)).byCategory.map((c) => ({
        name: c.name,
        total: c.total,
        subs: c.subcategories.map((s) => `${s.name}|${s.total}|${s.remainder}`),
      }));
    expect(breakdown(server.state)).toEqual(breakdown(log.state));
    expect(breakdown(server.state)).toEqual([
      { name: 'Pets', total: 4000, subs: ['Vet|4000|false'] },
      {
        name: 'Utilities',
        total: 3700,
        subs: ['Water|3000|false', 'Bins|500|false', 'Utilities|200|true'],
      },
    ]);
  });
});
