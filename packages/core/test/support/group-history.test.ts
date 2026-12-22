import { StoredEvent } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { everyExpense, computeBalances, project } from '../../src/index';
import { validateStateInvariants } from './state-invariants';
import { fcParams } from './fc-config';
import { buildHistory, groupHistory, historyPlan, type GroupHistory } from './group-history';

function tally(histories: readonly GroupHistory[]): Map<string, number> {
  const counts = new Map<string, number>();
  const bump = (key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);
  for (const h of histories) {
    for (const e of h.events) {
      bump(e.type);
      if (e.conflict) bump('conflict');
      if (e.type === 'expense.created') {
        bump(`method:${e.payload.split.method}`);
        if (e.payload.amount < 0) bump('refund');
        if (e.payload.currency !== 'EUR') bump('foreign');
        if (e.payload.payers.length > 1) bump('multi-payer');
        if (e.payload.shares.some((s) => s.amount === 0)) bump('zero-share');
      }
      if (e.type === 'member.added' && e.payload.periods.some((p) => p.join_date > '2020-01-10')) {
        bump('late-member');
      }
    }
    if (Object.values(h.state.expenses).some((x) => x.deleted)) bump('has-deleted-expense');
  }
  return counts;
}

describe('group history generator', () => {
  it('builds valid logs: schema, gap-free seq, versions, invariants', () => {
    fc.assert(
      fc.property(groupHistory, (h) => {
        const versions = new Map<string, number>();
        h.events.forEach((e, i) => {
          expect(e.seq).toBe(i + 1);
          expect(StoredEvent.safeParse(e).success).toBe(true);
          const version = (versions.get(e.entity_id) ?? 0) + 1;
          versions.set(e.entity_id, version);
          expect(e.entity_version).toBe(version);
        });
        expect(project(h.events)).toEqual(h.state);
        expect(validateStateInvariants(h.state)).toEqual([]);
        expect(() => computeBalances(everyExpense(h.state))).not.toThrow();
      }),
      fcParams(),
    );
  });

  it('is rebuilt identically from its plan', () => {
    fc.assert(
      fc.property(historyPlan, (plan) => {
        expect(buildHistory(plan).events).toEqual(buildHistory(plan).events);
      }),
      fcParams({ numRuns: 50 }),
    );
  });

  it('covers every split method, refunds, deletes, rollbacks and late members', () => {
    const counts = tally(fc.sample(groupHistory, { numRuns: 150, seed: 7 }));
    const required = [
      'group.created',
      'member.added',
      'expense.created',
      'expense.updated',
      'expense.deleted',
      'expense.restored',
      'expense.rate_confirmed',
      'settlement.created',
      'settlement.updated',
      'settlement.deleted',
      'settlement.restored',
      'entity.rolled_back',
      'member.period_changed',
      'member.archived',
      'method:equal',
      'method:exact',
      'method:percent',
      'method:weight',
      'method:item',
      'refund',
      'foreign',
      'multi-payer',
      'zero-share',
      'late-member',
      'conflict',
      'has-deleted-expense',
    ];
    for (const key of required) expect(counts.get(key) ?? 0, key).toBeGreaterThan(0);
  });
});
